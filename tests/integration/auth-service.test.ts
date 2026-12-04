import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/mail", () => ({ sendMail: vi.fn() }));

import { sendMail } from "@/server/mail";
import { db } from "@/server/db";
import { ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { createTotpSecret, currentTotp } from "@/features/auth/server/totp";
import {
  acceptInvite,
  authenticate,
  beginMfaEnrolment,
  confirmMfaEnrolment,
  inviteStaffUser,
  loadSessionUser,
  MAX_FAILED_LOGINS,
  requestPasswordReset,
  resetPassword,
  setUserActive,
} from "@/features/auth/server/service";
import { makeUser, staffCtx, TEST_PASSWORD, tokenFromMail } from "./helpers";

const sent = vi.mocked(sendMail);
const lastMailText = () => sent.mock.calls.at(-1)![0].text;

beforeEach(() => sent.mockClear());

describe("authenticate", () => {
  it("succeeds for a client with the right password (no MFA)", async () => {
    const u = await makeUser({ role: "CLIENT" });
    const r = await authenticate({ email: u.email, password: TEST_PASSWORD });
    expect(r).toMatchObject({ ok: true, user: { id: u.id, role: "CLIENT", mfaEnabled: false } });
    const audit = await db.auditLog.findFirst({ where: { actorId: u.id, action: "auth.login.success" } });
    expect(audit).not.toBeNull();
  });

  it("rejects unknown users and wrong passwords with the same reason", async () => {
    const u = await makeUser();
    expect(await authenticate({ email: "nobody@test.test", password: "x" })).toEqual({ ok: false, reason: "invalid" });
    expect(await authenticate({ email: u.email, password: "wrong-password" })).toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  it("rejects deactivated users even with the right password", async () => {
    const u = await makeUser({ active: false });
    expect(await authenticate({ email: u.email, password: TEST_PASSWORD })).toEqual({ ok: false, reason: "invalid" });
  });

  it(`locks the account after ${MAX_FAILED_LOGINS} failures, even for the right password`, async () => {
    const u = await makeUser();
    for (let i = 0; i < MAX_FAILED_LOGINS; i++) await authenticate({ email: u.email, password: "wrong-password" });
    expect(await authenticate({ email: u.email, password: TEST_PASSWORD })).toEqual({ ok: false, reason: "locked" });
    const locked = await db.auditLog.count({ where: { actorId: u.id, action: "auth.login.locked" } });
    expect(locked).toBe(1);
  });

  describe("with MFA enrolled", () => {
    it("requires a second factor after a correct password", async () => {
      const u = await makeUser({ mfaSecret: createTotpSecret() });
      expect(await authenticate({ email: u.email, password: TEST_PASSWORD })).toEqual({
        ok: false,
        reason: "mfa_required",
      });
    });

    it("does not reveal MFA status for a wrong password", async () => {
      const u = await makeUser({ mfaSecret: createTotpSecret() });
      expect(await authenticate({ email: u.email, password: "wrong-password" })).toEqual({
        ok: false,
        reason: "invalid",
      });
    });

    it("accepts a valid TOTP once and rejects replay", async () => {
      const secret = createTotpSecret();
      const u = await makeUser({ mfaSecret: secret });
      const otp = currentTotp(secret);
      expect((await authenticate({ email: u.email, password: TEST_PASSWORD, otp })).ok).toBe(true);
      expect(await authenticate({ email: u.email, password: TEST_PASSWORD, otp })).toEqual({
        ok: false,
        reason: "mfa_invalid",
      });
    });

    it("rejects a wrong code", async () => {
      const u = await makeUser({ mfaSecret: createTotpSecret() });
      expect(await authenticate({ email: u.email, password: TEST_PASSWORD, otp: "000000" })).toMatchObject({
        ok: false,
      });
    });
  });
});

describe("MFA enrolment", () => {
  it("enrols with a valid code and issues single-use recovery codes", async () => {
    const u = await makeUser({ role: "PARTNER" });
    const ctx = { userId: u.id, role: u.role, email: u.email, name: u.name };
    const { secret } = await beginMfaEnrolment(ctx);
    await expect(confirmMfaEnrolment(ctx, "000000")).rejects.toThrow(ValidationError);
    const { recoveryCodes } = await confirmMfaEnrolment(ctx, currentTotp(secret));
    expect(recoveryCodes).toHaveLength(10);

    const stored = await db.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(stored.mfaEnabledAt).not.toBeNull();
    expect(stored.mfaSecretEnc).not.toContain(secret); // encrypted at rest

    const code = recoveryCodes[0]!;
    expect((await authenticate({ email: u.email, password: TEST_PASSWORD, otp: code })).ok).toBe(true);
    expect(await authenticate({ email: u.email, password: TEST_PASSWORD, otp: code })).toEqual({
      ok: false,
      reason: "mfa_invalid",
    });
  });

  it("cannot be restarted once enabled (prevents silent MFA takeover)", async () => {
    const u = await makeUser({ mfaSecret: createTotpSecret() });
    await expect(beginMfaEnrolment({ userId: u.id, role: u.role, email: u.email, name: u.name })).rejects.toThrow(
      /already/,
    );
  });
});

describe("password reset", () => {
  it("resets with a single-use token and revokes existing sessions", async () => {
    const u = await makeUser();
    await requestPasswordReset(u.email);
    const token = tokenFromMail(lastMailText());
    expect(lastMailText()).toContain("/reset-password#token="); // token in fragment, not query

    await resetPassword(token, "a-brand-new-password");
    await expect(resetPassword(token, "another-new-password")).rejects.toThrow(ValidationError);

    expect((await authenticate({ email: u.email, password: "a-brand-new-password" })).ok).toBe(true);
    expect(await loadSessionUser(u.id, u.sessionVersion)).toBeNull(); // old JWTs rejected
  });

  it("does nothing (and sends nothing) for unknown emails", async () => {
    await requestPasswordReset("unknown@test.test");
    expect(sent).not.toHaveBeenCalled();
  });

  it("rejects expired tokens", async () => {
    const u = await makeUser();
    await requestPasswordReset(u.email);
    const token = tokenFromMail(lastMailText());
    await db.authToken.updateMany({ where: { userId: u.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(resetPassword(token, "a-brand-new-password")).rejects.toThrow(/expired/);
  });
});

describe("user administration", () => {
  it("lets an admin invite a preparer, who can then set a password", async () => {
    const admin = await makeUser({ role: "ADMIN" });
    const email = `invitee-${Date.now()}@test.test`;
    await inviteStaffUser(staffCtx(admin), { email, name: "New Preparer", role: "PREPARER" });
    await acceptInvite(tokenFromMail(lastMailText()), "invitee-password-123");
    expect((await authenticate({ email, password: "invitee-password-123" })).ok).toBe(true);
  });

  it("forbids preparers from inviting users", async () => {
    const prep = await makeUser({ role: "PREPARER" });
    await expect(
      inviteStaffUser(staffCtx(prep), { email: "x@test.test", name: "X", role: "PREPARER" }),
    ).rejects.toThrow(ForbiddenError);
  });

  it("only partners can invite partners", async () => {
    const admin = await makeUser({ role: "ADMIN" });
    await expect(
      inviteStaffUser(staffCtx(admin), { email: "p@test.test", name: "P", role: "PARTNER" }),
    ).rejects.toThrow(ValidationError);
  });

  it("deactivation revokes sessions; admins can't touch partners; nobody can touch themselves", async () => {
    const admin = await makeUser({ role: "ADMIN" });
    const prep = await makeUser({ role: "PREPARER" });
    const partner = await makeUser({ role: "PARTNER" });

    await setUserActive(staffCtx(admin), prep.id, false);
    expect(await loadSessionUser(prep.id, prep.sessionVersion)).toBeNull();

    await expect(setUserActive(staffCtx(admin), partner.id, false)).rejects.toThrow(NotFoundError);
    await expect(setUserActive(staffCtx(admin), admin.id, false)).rejects.toThrow(ValidationError);
  });
});
