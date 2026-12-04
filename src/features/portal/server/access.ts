import "server-only";
import { assertCan, type AuthContext } from "@/server/authz/guards";
import { engagementScope } from "@/server/authz/scope";
import { db, type DbTx } from "@/server/db";
import { NotFoundError } from "@/server/errors";
import { env } from "@/server/env";
import { logger } from "@/server/logger";
import { sendMail } from "@/server/mail";

/**
 * Role check for job-level portal features (documents, requests, messages, signatures).
 * Staff need sensitive-data access (admins have none, per the role matrix); staff writes also
 * need `engagement:write`. Portal users are checked record by record through `loadJob`.
 */
export function assertJobFeature(ctx: AuthContext, mode: "read" | "write") {
  if (ctx.kind === "client") return assertCan(ctx, "portal:access");
  assertCan(ctx, "client:readSensitive");
  if (mode === "write") assertCan(ctx, "engagement:write");
}

/** A job the user may reach, or NotFound (also for other clients' jobs, to avoid ID probing). */
export async function loadJob(ctx: AuthContext, engagementId: string, tx: DbTx = db) {
  const job = await tx.engagement.findFirst({
    where: { AND: [{ id: engagementId }, engagementScope(ctx)] },
    select: {
      id: true,
      name: true,
      status: true,
      taxYear: true,
      clientId: true,
      preparerId: true,
      reviewerId: true,
      partnerId: true,
      client: { select: { displayName: true } },
    },
  });
  if (!job) throw new NotFoundError("Job");
  return job;
}

/** Active portal users linked to a client (notification recipients, signers). */
export function portalUsersFor(clientId: string, tx: DbTx = db) {
  return tx.user.findMany({
    where: { role: "CLIENT", isActive: true, clientAccess: { some: { clientId } } },
    select: { id: true, name: true, email: true },
    orderBy: { name: "asc" },
  });
}

/**
 * Best-effort notification emails. They never carry client data beyond what the recipient is
 * entitled to, and a mail failure never fails the action that triggered it.
 */
export async function notify(to: readonly string[], subject: string, text: string) {
  for (const address of new Set(to)) {
    try {
      await sendMail({ to: address, subject, text });
    } catch (err) {
      logger.warn({ err: err instanceof Error ? err.message : "unknown", subject }, "notification not sent");
    }
  }
}

/** Absolute link for emails. */
export function appLink(path: string) {
  return `${env().APP_URL}${path}`;
}
