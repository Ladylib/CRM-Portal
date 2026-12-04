import "server-only";
import type { Role } from "@/generated/prisma/enums";
import { recordAudit } from "@/features/audit/server/audit";
import { assertCan, type StaffContext, type SessionUserContext } from "@/server/authz/guards";
import { decryptField, encryptField, randomToken, sha256 } from "@/server/crypto";
import { db } from "@/server/db";
import { env } from "@/server/env";
import { ConflictError, NotFoundError, ValidationError } from "@/server/errors";
import { sendMail } from "@/server/mail";
import type { RequestMeta } from "@/server/request-meta";
import type { LoginInput } from "../schemas";
import { fakeVerify, hashPassword, verifyPassword } from "./password";
import { generateRecoveryCodes, hashRecoveryCode, looksLikeRecoveryCode } from "./recovery-codes";
import { checkTotp, createTotpSecret, totpUri } from "./totp";

export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MINUTES = 15;
const RESET_TOKEN_TTL_MIN = 60;
const INVITE_TOKEN_TTL_HOURS = 72;

export type AuthenticatedUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
  sessionVersion: number;
  mfaEnabled: boolean;
};

export type AuthResult =
  { ok: true; user: AuthenticatedUser } | { ok: false; reason: "invalid" | "locked" | "mfa_required" | "mfa_invalid" };

// ───────────────────────── Login ─────────────────────────

export async function authenticate(input: LoginInput, meta: RequestMeta = {}): Promise<AuthResult> {
  const user = await db.user.findUnique({ where: { email: input.email } });

  if (!user || !user.passwordHash || !user.isActive) {
    await fakeVerify(input.password);
    await recordAudit(
      {
        action: "auth.login.failure",
        actorId: user?.id,
        actorRole: user?.role,
        metadata: { reason: "unknown_or_inactive" },
      },
      { meta },
    );
    return { ok: false, reason: "invalid" };
  }

  if (user.lockedUntil && user.lockedUntil > new Date()) {
    await recordAudit({ action: "auth.login.locked", actorId: user.id, actorRole: user.role }, { meta });
    return { ok: false, reason: "locked" };
  }

  if (!(await verifyPassword(user.passwordHash, input.password))) {
    await registerFailure(user.id, user.role, "bad_password", meta);
    return { ok: false, reason: "invalid" };
  }

  if (user.mfaEnabledAt && user.mfaSecretEnc) {
    if (!input.otp) return { ok: false, reason: "mfa_required" };
    const ok = await consumeSecondFactor(user.id, user.mfaSecretEnc, user.mfaLastUsedStep, input.otp, user.role, meta);
    if (!ok) {
      await registerFailure(user.id, user.role, "bad_otp", meta);
      return { ok: false, reason: "mfa_invalid" };
    }
  }

  const updated = await db.user.update({
    where: { id: user.id },
    data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() },
  });
  await recordAudit({ action: "auth.login.success", actorId: user.id, actorRole: user.role }, { meta });

  return {
    ok: true,
    user: {
      id: updated.id,
      name: updated.name,
      email: updated.email,
      role: updated.role,
      sessionVersion: updated.sessionVersion,
      mfaEnabled: Boolean(updated.mfaEnabledAt),
    },
  };
}

async function registerFailure(userId: string, role: Role, reason: string, meta: RequestMeta) {
  const u = await db.user.update({
    where: { id: userId },
    data: { failedLogins: { increment: 1 } },
    select: { failedLogins: true },
  });
  const lock = u.failedLogins >= MAX_FAILED_LOGINS;
  if (lock) {
    await db.user.update({
      where: { id: userId },
      data: { lockedUntil: new Date(Date.now() + LOCKOUT_MINUTES * 60_000), failedLogins: 0 },
    });
  }
  await recordAudit(
    { action: "auth.login.failure", actorId: userId, actorRole: role, metadata: { reason, locked: lock } },
    { meta },
  );
}

/** Accepts a TOTP code (with replay protection) or a single-use recovery code. */
async function consumeSecondFactor(
  userId: string,
  secretEnc: string,
  lastStep: number | null,
  otp: string,
  role: Role,
  meta: RequestMeta,
): Promise<boolean> {
  const totp = checkTotp(decryptField(secretEnc), otp, lastStep);
  if (totp.valid) {
    // Conditional update makes concurrent reuse of the same code fail.
    const res = await db.user.updateMany({
      where: { id: userId, OR: [{ mfaLastUsedStep: null }, { mfaLastUsedStep: { lt: totp.step } }] },
      data: { mfaLastUsedStep: totp.step },
    });
    return res.count === 1;
  }
  if (looksLikeRecoveryCode(otp)) {
    const res = await db.mfaRecoveryCode.updateMany({
      where: { userId, codeHash: hashRecoveryCode(otp), usedAt: null },
      data: { usedAt: new Date() },
    });
    if (res.count === 1) {
      await recordAudit({ action: "auth.mfa.recovery_used", actorId: userId, actorRole: role }, { meta });
      return true;
    }
  }
  return false;
}

/**
 * Where a user lands right after a successful sign-in. Resolved once, server-side, so the
 * login action can redirect in a single hop (chained redirects leave the URL stale).
 */
export async function postLoginPath(email: string): Promise<"/portal" | "/mfa/setup" | "/dashboard" | "/login"> {
  const user = await db.user.findUnique({
    where: { email },
    select: { role: true, mfaEnabledAt: true, isActive: true },
  });
  if (!user?.isActive) return "/login";
  if (user.role === "CLIENT") return "/portal";
  return user.mfaEnabledAt ? "/dashboard" : "/mfa/setup";
}

/** Validates a JWT's claims against the DB: user active and session not revoked. */
export async function loadSessionUser(userId: string, sessionVersion: number) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, email: true, role: true, isActive: true, sessionVersion: true, mfaEnabledAt: true },
  });
  if (!user || !user.isActive || user.sessionVersion !== sessionVersion) return null;
  return user;
}

// ───────────────────────── MFA enrolment ─────────────────────────

/** Starts (or restarts) TOTP enrolment. Only allowed while MFA is not yet enabled. */
export async function beginMfaEnrolment(ctx: SessionUserContext) {
  const user = await db.user.findUniqueOrThrow({ where: { id: ctx.userId } });
  if (user.mfaEnabledAt) throw new ConflictError("Two-factor authentication is already set up.");
  const secret = createTotpSecret();
  await db.user.update({ where: { id: user.id }, data: { mfaSecretEnc: encryptField(secret), mfaLastUsedStep: null } });
  return { secret, uri: totpUri(secret, user.email) };
}

/** Confirms enrolment with a valid code; returns recovery codes (shown once, stored hashed). */
export async function confirmMfaEnrolment(ctx: SessionUserContext, code: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id: ctx.userId } });
  if (user.mfaEnabledAt) throw new ConflictError("Two-factor authentication is already set up.");
  if (!user.mfaSecretEnc) throw new ValidationError("Start setup again.");
  const check = checkTotp(decryptField(user.mfaSecretEnc), code, null);
  if (!check.valid) throw new ValidationError("That code didn't match. Check your device's time and try again.");

  const codes = generateRecoveryCodes();
  await db.$transaction(async (tx) => {
    await tx.mfaRecoveryCode.deleteMany({ where: { userId: user.id } });
    await tx.mfaRecoveryCode.createMany({
      data: codes.map((c) => ({ userId: user.id, codeHash: hashRecoveryCode(c) })),
    });
    await tx.user.update({ where: { id: user.id }, data: { mfaEnabledAt: new Date(), mfaLastUsedStep: check.step } });
    await recordAudit({ action: "auth.mfa.enrolled", actorId: user.id, actorRole: user.role }, { tx });
  });
  return { recoveryCodes: codes };
}

// ───────────────────────── Password reset & invites ─────────────────────────

/** Always resolves the same way whether or not the email exists (no enumeration). */
export async function requestPasswordReset(email: string) {
  const user = await db.user.findUnique({ where: { email } });
  if (!user || !user.isActive || !user.passwordHash) return;
  const token = randomToken();
  await db.authToken.create({
    data: {
      userId: user.id,
      type: "PASSWORD_RESET",
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MIN * 60_000),
    },
  });
  const path = user.role === "CLIENT" ? "/portal/reset-password" : "/reset-password";
  // Token travels in the URL fragment, which browsers never send to servers or proxies.
  await sendMail({
    to: user.email,
    subject: "Reset your password",
    text: `Use this link within ${RESET_TOKEN_TTL_MIN} minutes to reset your password:\n\n${env().APP_URL}${path}#token=${token}\n\nIf you didn't ask for this, ignore this email.`,
  });
  await recordAudit({ action: "auth.password_reset.requested", actorId: user.id, actorRole: user.role });
}

async function consumeToken(type: "PASSWORD_RESET" | "INVITE", token: string) {
  const record = await db.authToken.findUnique({ where: { tokenHash: sha256(token) } });
  if (!record || record.type !== type || record.usedAt || record.expiresAt < new Date()) {
    throw new ValidationError("This link is invalid or has expired.");
  }
  const claimed = await db.authToken.updateMany({
    where: { id: record.id, usedAt: null },
    data: { usedAt: new Date() },
  });
  if (claimed.count !== 1) throw new ValidationError("This link is invalid or has expired.");
  return record;
}

export async function resetPassword(token: string, password: string) {
  const record = await consumeToken("PASSWORD_RESET", token);
  const user = await db.user.update({
    where: { id: record.userId },
    data: {
      passwordHash: await hashPassword(password),
      failedLogins: 0,
      lockedUntil: null,
      sessionVersion: { increment: 1 }, // sign out everywhere
    },
  });
  await recordAudit({ action: "auth.password_reset.completed", actorId: user.id, actorRole: user.role });
  return { role: user.role };
}

export async function acceptInvite(token: string, password: string) {
  const record = await consumeToken("INVITE", token);
  const user = await db.user.update({
    where: { id: record.userId },
    data: { passwordHash: await hashPassword(password), isActive: true },
  });
  await recordAudit({ action: "auth.invite.accepted", actorId: user.id, actorRole: user.role });
  return { role: user.role };
}

// ───────────────────────── User administration ─────────────────────────

export async function inviteStaffUser(
  ctx: StaffContext,
  input: { email: string; name: string; role: "PARTNER" | "PREPARER" | "ADMIN" },
) {
  assertCan(ctx, "users:manage");
  // Only partners may create partners.
  if (input.role === "PARTNER" && ctx.role !== "PARTNER")
    throw new ValidationError("Only a partner can invite a partner.");
  const existing = await db.user.findUnique({ where: { email: input.email } });
  if (existing) throw new ConflictError("A user with that email already exists.");

  const token = randomToken();
  const user = await db.$transaction(async (tx) => {
    const u = await tx.user.create({ data: { email: input.email, name: input.name, role: input.role } });
    await tx.authToken.create({
      data: {
        userId: u.id,
        type: "INVITE",
        tokenHash: sha256(token),
        expiresAt: new Date(Date.now() + INVITE_TOKEN_TTL_HOURS * 3_600_000),
      },
    });
    await recordAudit(
      {
        action: "user.invited",
        actorId: ctx.userId,
        actorRole: ctx.role,
        entityType: "User",
        entityId: u.id,
        metadata: { role: input.role },
      },
      { tx },
    );
    return u;
  });
  await sendMail({
    to: user.email,
    subject: "You've been invited to CRM Portal",
    text: `${ctx.name} invited you to CRM Portal. Set your password within ${INVITE_TOKEN_TTL_HOURS} hours:\n\n${env().APP_URL}/invite#token=${token}`,
  });
  return { id: user.id };
}

export async function listStaffUsers(ctx: StaffContext) {
  assertCan(ctx, "users:manage");
  return db.user.findMany({
    where: { role: { not: "CLIENT" } },
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      isActive: true,
      mfaEnabledAt: true,
      lastLoginAt: true,
      passwordHash: false,
    },
  });
}

export async function setUserActive(ctx: StaffContext, userId: string, active: boolean) {
  assertCan(ctx, "users:manage");
  if (userId === ctx.userId) throw new ValidationError("You can't change your own access.");
  const target = await db.user.findUnique({ where: { id: userId } });
  if (!target || target.role === "CLIENT") throw new NotFoundError("User");
  if (target.role === "PARTNER" && ctx.role !== "PARTNER") throw new NotFoundError("User");
  await db.user.update({
    where: { id: userId },
    data: { isActive: active, ...(active ? {} : { sessionVersion: { increment: 1 } }) },
  });
  await recordAudit({
    action: active ? "user.activated" : "user.deactivated",
    actorId: ctx.userId,
    actorRole: ctx.role,
    entityType: "User",
    entityId: userId,
  });
}
