import "server-only";
import { recordActivity } from "@/features/activity/server/service";
import { recordAudit } from "@/features/audit/server/audit";
import { assertStaff, can, type AuthContext, type StaffContext } from "@/server/authz/guards";
import { randomToken, sha256 } from "@/server/crypto";
import { db } from "@/server/db";
import { ConflictError, ForbiddenError, NotFoundError } from "@/server/errors";
import type { PortalInviteInput } from "../schemas";
import { appLink, notify } from "./access";

const INVITE_TOKEN_TTL_HOURS = 72;

/** Partners and preparers manage portal access for their clients; admins (users:manage) too. */
function assertManagesPortal(ctx: AuthContext): StaffContext {
  assertStaff(ctx);
  if (!can(ctx, "client:write") && !can(ctx, "users:manage")) throw new ForbiddenError();
  return ctx;
}

export async function listPortalAccess(ctx: AuthContext, clientId: string) {
  assertManagesPortal(ctx);
  const client = await db.client.findUnique({ where: { id: clientId }, select: { id: true } });
  if (!client) throw new NotFoundError("Client");
  const rows = await db.clientPortalAccess.findMany({
    where: { clientId },
    orderBy: { createdAt: "asc" },
    select: {
      createdAt: true,
      user: { select: { id: true, name: true, email: true, isActive: true, passwordHash: true, lastLoginAt: true } },
    },
  });
  return rows.map(({ createdAt, user: { passwordHash, ...user } }) => ({
    ...user,
    grantedAt: createdAt,
    invitePending: !passwordHash,
  }));
}

/**
 * Gives someone portal access to a client. A new email gets a CLIENT account and an invitation;
 * an existing portal user is simply linked (one login can cover several clients, e.g. a person
 * and their company). Staff accounts can never be linked.
 */
export async function invitePortalUser(ctx: AuthContext, clientId: string, input: PortalInviteInput) {
  const staff = assertManagesPortal(ctx);
  const client = await db.client.findUnique({ where: { id: clientId }, select: { id: true, status: true } });
  if (!client) throw new NotFoundError("Client");
  if (client.status === "ARCHIVED") throw new ConflictError("Archived clients can't be given portal access.");

  const existing = await db.user.findUnique({ where: { email: input.email } });
  if (existing && existing.role !== "CLIENT") throw new ConflictError("That email belongs to a staff account.");
  if (existing) {
    const linked = await db.clientPortalAccess.findUnique({
      where: { userId_clientId: { userId: existing.id, clientId } },
    });
    if (linked) throw new ConflictError("That person already has access to this client.");
  }

  const token = existing?.passwordHash ? null : randomToken();
  const user = await db.$transaction(async (tx) => {
    const u = existing ?? (await tx.user.create({ data: { email: input.email, name: input.name, role: "CLIENT" } }));
    await tx.clientPortalAccess.create({ data: { userId: u.id, clientId, grantedById: staff.userId } });
    if (token) {
      // Fresh invitation (also replaces an unused one for a person who never set a password).
      await tx.authToken.updateMany({
        where: { userId: u.id, type: "INVITE", usedAt: null },
        data: { expiresAt: new Date() },
      });
      await tx.authToken.create({
        data: {
          userId: u.id,
          type: "INVITE",
          tokenHash: sha256(token),
          expiresAt: new Date(Date.now() + INVITE_TOKEN_TTL_HOURS * 3_600_000),
        },
      });
    }
    await recordActivity(
      { clientId, actorId: staff.userId, type: "portal.access_granted", summary: `Portal access given to ${u.name}` },
      tx,
    );
    await recordAudit(
      {
        action: "portal.access.grant",
        actorId: staff.userId,
        actorRole: staff.role,
        entityType: "User",
        entityId: u.id,
        clientId,
        metadata: { newUser: !existing },
      },
      { tx },
    );
    return u;
  });

  await notify(
    [user.email],
    token ? "You've been invited to your client portal" : "You have access to another account",
    token
      ? `${staff.name} invited you to the client portal, where you can upload documents, message us and sign your returns.\n\nSet your password within ${INVITE_TOKEN_TTL_HOURS} hours:\n\n${appLink("/portal/invite")}#token=${token}`
      : `${staff.name} gave you access to another account in your client portal.\n\n${appLink("/portal")}`,
  );
  return { userId: user.id, invited: !!token };
}

/** Removes a person's access to one client. Takes effect on their next request. */
export async function revokePortalAccess(ctx: AuthContext, clientId: string, userId: string) {
  const staff = assertManagesPortal(ctx);
  const link = await db.clientPortalAccess.findUnique({
    where: { userId_clientId: { userId, clientId } },
    select: { user: { select: { name: true } } },
  });
  if (!link) throw new NotFoundError("Portal access");
  await db.$transaction(async (tx) => {
    await tx.clientPortalAccess.delete({ where: { userId_clientId: { userId, clientId } } });
    await recordActivity(
      {
        clientId,
        actorId: staff.userId,
        type: "portal.access_revoked",
        summary: `Portal access removed for ${link.user.name}`,
      },
      tx,
    );
    await recordAudit(
      {
        action: "portal.access.revoke",
        actorId: staff.userId,
        actorRole: staff.role,
        entityType: "User",
        entityId: userId,
        clientId,
      },
      { tx },
    );
  });
}
