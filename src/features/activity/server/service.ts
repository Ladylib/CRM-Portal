import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { assertCan, assertStaff, type AuthContext } from "@/server/authz/guards";
import { db, type DbTx } from "@/server/db";
import { NotFoundError } from "@/server/errors";

export type ActivityInput = {
  clientId: string;
  engagementId?: string;
  actorId: string | null;
  /** `domain.verb`, e.g. client.created, note.added, relationship.added */
  type: string;
  /** Human-readable, shown on the timeline. Never include sensitive values (tax IDs, note text). */
  summary: string;
  metadata?: Prisma.InputJsonObject;
};

export async function recordActivity(input: ActivityInput, tx: DbTx = db) {
  await tx.activityEvent.create({ data: input });
}

export async function listClientActivity(ctx: AuthContext, clientId: string, limit = 50) {
  assertStaff(ctx);
  assertCan(ctx, "client:read");
  const exists = await db.client.findUnique({ where: { id: clientId }, select: { id: true } });
  if (!exists) throw new NotFoundError("Client");
  return db.activityEvent.findMany({
    where: { clientId },
    orderBy: { occurredAt: "desc" },
    take: Math.min(Math.max(limit, 1), 200),
    select: { id: true, type: true, summary: true, occurredAt: true, actor: { select: { name: true } } },
  });
}
