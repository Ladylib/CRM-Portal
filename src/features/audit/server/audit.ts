import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { Role } from "@/generated/prisma/enums";
import { db, type DbTx } from "@/server/db";
import { logger } from "@/server/logger";
import { getRequestMeta, type RequestMeta } from "@/server/request-meta";

/**
 * Audit action names: `domain.verb[.qualifier]`.
 * Keep this list in sync with what the app records; it doubles as documentation.
 */
export type AuditAction =
  | "auth.login.success"
  | "auth.login.failure"
  | "auth.login.locked"
  | "auth.logout"
  | "auth.mfa.enrolled"
  | "auth.mfa.recovery_used"
  | "auth.password_reset.requested"
  | "auth.password_reset.completed"
  | "auth.invite.accepted"
  | "user.invited"
  | "user.activated"
  | "user.deactivated"
  | (string & {}); // later phases add more (client.update, document.download, ...)

export type AuditEntry = {
  action: AuditAction;
  actorId?: string | null;
  actorRole?: Role | null;
  entityType?: string;
  entityId?: string;
  clientId?: string;
  /** Non-sensitive context only: field names changed, reasons, counts. Never values like tax IDs. */
  metadata?: Prisma.InputJsonObject;
};

export async function recordAudit(entry: AuditEntry, opts: { tx?: DbTx; meta?: RequestMeta } = {}) {
  const meta = opts.meta ?? (await getRequestMeta());
  const client = opts.tx ?? db;
  await client.auditLog.create({
    data: {
      action: entry.action,
      actorId: entry.actorId ?? null,
      actorRole: entry.actorRole ?? null,
      entityType: entry.entityType,
      entityId: entry.entityId,
      clientId: entry.clientId,
      metadata: entry.metadata,
      ip: meta.ip,
      userAgent: meta.userAgent,
    },
  });
  logger.info({ audit: entry.action, actorId: entry.actorId, entityType: entry.entityType }, "audit");
}
