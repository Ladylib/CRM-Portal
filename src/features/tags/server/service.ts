import "server-only";
import { recordActivity } from "@/features/activity/server/service";
import { recordAudit } from "@/features/audit/server/audit";
import { assertCan, assertStaff, type AuthContext } from "@/server/authz/guards";
import { db } from "@/server/db";
import { NotFoundError } from "@/server/errors";

export async function listTags(ctx: AuthContext) {
  assertStaff(ctx);
  assertCan(ctx, "client:read");
  return db.tag.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true, color: true, _count: { select: { clients: true } } },
  });
}

/** Adds a tag to a client, creating the tag (case-insensitive match on name) if needed. */
export async function addTagToClient(ctx: AuthContext, clientId: string, name: string) {
  assertStaff(ctx);
  assertCan(ctx, "client:write");
  return db.$transaction(async (tx) => {
    const client = await tx.client.findUnique({ where: { id: clientId }, select: { id: true } });
    if (!client) throw new NotFoundError("Client");
    const tag =
      (await tx.tag.findFirst({ where: { name: { equals: name, mode: "insensitive" } } })) ??
      (await tx.tag.create({ data: { name } }));
    const existing = await tx.clientTag.findUnique({ where: { clientId_tagId: { clientId, tagId: tag.id } } });
    if (existing) return { tagId: tag.id };
    await tx.clientTag.create({ data: { clientId, tagId: tag.id } });
    await recordActivity(
      { clientId, actorId: ctx.userId, type: "tag.added", summary: `${ctx.name} added tag "${tag.name}"` },
      tx,
    );
    await recordAudit(
      {
        action: "client.tag.add",
        actorId: ctx.userId,
        actorRole: ctx.role,
        entityType: "Client",
        entityId: clientId,
        clientId,
        metadata: { tagId: tag.id },
      },
      { tx },
    );
    return { tagId: tag.id };
  });
}

export async function removeTagFromClient(ctx: AuthContext, clientId: string, tagId: string) {
  assertStaff(ctx);
  assertCan(ctx, "client:write");
  await db.$transaction(async (tx) => {
    const link = await tx.clientTag.findUnique({
      where: { clientId_tagId: { clientId, tagId } },
      include: { tag: true },
    });
    if (!link) throw new NotFoundError("Tag");
    await tx.clientTag.delete({ where: { clientId_tagId: { clientId, tagId } } });
    await recordActivity(
      { clientId, actorId: ctx.userId, type: "tag.removed", summary: `${ctx.name} removed tag "${link.tag.name}"` },
      tx,
    );
    await recordAudit(
      {
        action: "client.tag.remove",
        actorId: ctx.userId,
        actorRole: ctx.role,
        entityType: "Client",
        entityId: clientId,
        clientId,
        metadata: { tagId },
      },
      { tx },
    );
  });
}
