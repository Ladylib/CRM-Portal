import "server-only";
import type { ClientType, RelationshipType } from "@/generated/prisma/enums";
import { recordActivity } from "@/features/activity/server/service";
import { recordAudit } from "@/features/audit/server/audit";
import { assertCan, assertStaff, type AuthContext } from "@/server/authz/guards";
import { db } from "@/server/db";
import { NotFoundError, ValidationError } from "@/server/errors";
import { RELATIONSHIP_LABELS, type AddRelationshipInput } from "../schemas";

/** Relationships whose meaning is the same in both directions (stored once). */
const SYMMETRIC: ReadonlySet<RelationshipType> = new Set(["SPOUSE", "RELATED_ENTITY"]);

/** Which client types are allowed on each side. */
const RULES: Record<RelationshipType, { from: ClientType[]; to: ClientType[] }> = {
  SPOUSE: { from: ["INDIVIDUAL"], to: ["INDIVIDUAL"] },
  DEPENDANT: { from: ["INDIVIDUAL"], to: ["INDIVIDUAL"] },
  DIRECTOR: { from: ["INDIVIDUAL"], to: ["COMPANY"] },
  SHAREHOLDER: { from: ["INDIVIDUAL", "COMPANY", "TRUST"], to: ["COMPANY"] },
  PARTNER: { from: ["INDIVIDUAL", "COMPANY"], to: ["PARTNERSHIP"] },
  TRUSTEE: { from: ["INDIVIDUAL", "COMPANY"], to: ["TRUST"] },
  BENEFICIARY: { from: ["INDIVIDUAL", "COMPANY", "TRUST"], to: ["TRUST"] },
  RELATED_ENTITY: {
    from: ["COMPANY", "PARTNERSHIP", "TRUST", "INDIVIDUAL"],
    to: ["COMPANY", "PARTNERSHIP", "TRUST", "INDIVIDUAL"],
  },
};

export async function listRelationships(ctx: AuthContext, clientId: string) {
  assertStaff(ctx);
  assertCan(ctx, "client:read");
  const client = await db.client.findUnique({ where: { id: clientId }, select: { id: true } });
  if (!client) throw new NotFoundError("Client");
  const other = { select: { id: true, displayName: true, type: true, status: true } } as const;
  const [outgoing, incoming] = await db.$transaction([
    db.clientRelationship.findMany({ where: { fromClientId: clientId }, include: { to: other } }),
    db.clientRelationship.findMany({ where: { toClientId: clientId }, include: { from: other } }),
  ]);
  return [
    ...outgoing.map((r) => ({
      id: r.id,
      type: r.type,
      label: RELATIONSHIP_LABELS[r.type].outgoing,
      notes: r.notes,
      other: r.to,
    })),
    ...incoming.map((r) => ({
      id: r.id,
      type: r.type,
      label: RELATIONSHIP_LABELS[r.type].incoming,
      notes: r.notes,
      other: r.from,
    })),
  ].sort((a, b) => a.label.localeCompare(b.label) || a.other.displayName.localeCompare(b.other.displayName));
}

/** Candidates for the "add relationship" picker (active, not archived, not self). */
export async function listRelationshipCandidates(ctx: AuthContext, clientId: string) {
  assertStaff(ctx);
  assertCan(ctx, "client:write");
  return db.client.findMany({
    where: { id: { not: clientId }, status: { not: "ARCHIVED" } },
    orderBy: { displayName: "asc" },
    take: 500,
    select: { id: true, displayName: true, type: true },
  });
}

export async function addRelationship(ctx: AuthContext, input: AddRelationshipInput) {
  assertStaff(ctx);
  assertCan(ctx, "client:write");
  const invalid = (msg: string) => new ValidationError(msg, { toClientId: [msg] });
  if (input.fromClientId === input.toClientId) throw invalid("A client can't be related to itself.");

  return db.$transaction(async (tx) => {
    // Sequential: one interactive transaction = one connection.
    const from = await tx.client.findUnique({ where: { id: input.fromClientId } });
    const to = await tx.client.findUnique({ where: { id: input.toClientId } });
    if (!from) throw new NotFoundError("Client");
    if (!to) throw invalid("Choose a valid client.");

    const rule = RULES[input.type];
    if (!rule.from.includes(from.type) || !rule.to.includes(to.type)) {
      throw invalid(`${from.displayName} can't be "${RELATIONSHIP_LABELS[input.type].option}" ${to.displayName}.`);
    }

    const duplicate = await tx.clientRelationship.findFirst({
      where: {
        type: input.type,
        OR: [
          { fromClientId: from.id, toClientId: to.id },
          ...(SYMMETRIC.has(input.type) ? [{ fromClientId: to.id, toClientId: from.id }] : []),
        ],
      },
    });
    if (duplicate) throw invalid("That relationship already exists.");

    const rel = await tx.clientRelationship.create({
      data: { fromClientId: from.id, toClientId: to.id, type: input.type, notes: input.notes },
    });
    const label = RELATIONSHIP_LABELS[input.type].outgoing.toLowerCase();
    const summary = `${ctx.name} recorded ${from.displayName} as ${label} ${to.displayName}`;
    for (const clientId of [from.id, to.id]) {
      await recordActivity({ clientId, actorId: ctx.userId, type: "relationship.added", summary }, tx);
    }
    await recordAudit(
      {
        action: "relationship.create",
        actorId: ctx.userId,
        actorRole: ctx.role,
        entityType: "ClientRelationship",
        entityId: rel.id,
        clientId: from.id,
        metadata: { type: input.type, toClientId: to.id },
      },
      { tx },
    );
    return { id: rel.id };
  });
}

export async function removeRelationship(ctx: AuthContext, relationshipId: string) {
  assertStaff(ctx);
  assertCan(ctx, "client:write");
  await db.$transaction(async (tx) => {
    const rel = await tx.clientRelationship.findUnique({
      where: { id: relationshipId },
      include: { from: { select: { displayName: true } }, to: { select: { displayName: true } } },
    });
    if (!rel) throw new NotFoundError("Relationship");
    await tx.clientRelationship.delete({ where: { id: rel.id } });
    const summary = `${ctx.name} removed the link between ${rel.from.displayName} and ${rel.to.displayName}`;
    for (const clientId of [rel.fromClientId, rel.toClientId]) {
      await recordActivity({ clientId, actorId: ctx.userId, type: "relationship.removed", summary }, tx);
    }
    await recordAudit(
      {
        action: "relationship.delete",
        actorId: ctx.userId,
        actorRole: ctx.role,
        entityType: "ClientRelationship",
        entityId: rel.id,
        clientId: rel.fromClientId,
        metadata: { type: rel.type, toClientId: rel.toClientId },
      },
      { tx },
    );
  });
}
