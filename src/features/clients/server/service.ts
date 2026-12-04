import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { recordActivity } from "@/features/activity/server/service";
import { recordAudit } from "@/features/audit/server/audit";
import { assertCan, assertStaff, type AuthContext, type StaffContext } from "@/server/authz/guards";
import { blindIndex, decryptField, encryptField } from "@/server/crypto";
import { db, type DbTx } from "@/server/db";
import { NotFoundError, ValidationError } from "@/server/errors";
import type { ClientInput, ClientListQuery, ContactInput } from "../schemas";

export const PAGE_SIZE = 25;

const CONTACT_FIELDS = [
  "email",
  "phone",
  "addressLine1",
  "addressLine2",
  "city",
  "region",
  "postalCode",
  "country",
] as const;

// Fields compared to work out "what changed" for the timeline and audit (names only, never values).
const TRACKED_FIELDS = [
  "status",
  "displayName",
  "firstName",
  "lastName",
  "dateOfBirth",
  "legalName",
  "registrationNumber",
  "jurisdictionId",
  "fiscalYearEndMonth",
  "fiscalYearEndDay",
  "managerId",
  ...CONTACT_FIELDS,
] as const;

function staff(ctx: AuthContext): StaffContext {
  assertStaff(ctx);
  return ctx;
}

/** Loads a client for staff, or throws NotFound. */
async function requireClient(id: string, tx: DbTx = db) {
  const client = await tx.client.findUnique({ where: { id } });
  if (!client) throw new NotFoundError("Client");
  return client;
}

// ───────────────────────── Reads ─────────────────────────

export async function listClients(ctx: AuthContext, query: ClientListQuery) {
  const s = staff(ctx);
  assertCan(s, "client:read");

  const where: Prisma.ClientWhereInput = {
    type: query.type,
    // Archived clients are hidden unless explicitly filtered for.
    status: query.status ?? { not: "ARCHIVED" },
    managerId: query.managerId,
    ...(query.tagId ? { tags: { some: { tagId: query.tagId } } } : {}),
    ...(query.q
      ? {
          OR: [
            { displayName: { contains: query.q, mode: "insensitive" } },
            { legalName: { contains: query.q, mode: "insensitive" } },
            { firstName: { contains: query.q, mode: "insensitive" } },
            { lastName: { contains: query.q, mode: "insensitive" } },
            { email: { contains: query.q, mode: "insensitive" } },
            { registrationNumber: { equals: query.q, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [items, total] = await db.$transaction([
    db.client.findMany({
      where,
      orderBy: [{ displayName: "asc" }, { id: "asc" }],
      skip: (query.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        displayName: true,
        type: true,
        status: true,
        taxIdLast4: true,
        email: true,
        manager: { select: { name: true } },
        jurisdiction: { select: { code: true } },
        tags: { select: { tag: { select: { id: true, name: true, color: true } } } },
      },
    }),
    db.client.count({ where }),
  ]);
  return { items, total, page: query.page, pageSize: PAGE_SIZE, pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
}

/** Staff-facing profile. Tax ID is never returned here, only its last 4 digits. */
export async function getClientProfile(ctx: AuthContext, id: string) {
  // Portal users don't use this API; treat as not found rather than revealing existence.
  if (ctx.kind !== "staff") throw new NotFoundError("Client");
  assertCan(ctx, "client:read");
  const client = await db.client.findUnique({
    where: { id },
    include: {
      jurisdiction: { select: { id: true, code: true, name: true, taxIdLabel: true } },
      manager: { select: { id: true, name: true } },
      tags: { select: { tag: { select: { id: true, name: true, color: true } } }, orderBy: { tag: { name: "asc" } } },
    },
  });
  if (!client) throw new NotFoundError("Client");
  const { taxIdEnc, taxIdHash, ...safe } = client;
  void taxIdHash;
  return { ...safe, hasTaxId: Boolean(taxIdEnc), tags: client.tags.map((t) => t.tag) };
}
export type ClientProfile = Awaited<ReturnType<typeof getClientProfile>>;

/** Decrypts the tax ID for display. Every reveal is audited. */
export async function revealTaxId(ctx: AuthContext, id: string): Promise<string> {
  const s = staff(ctx);
  assertCan(s, "client:readSensitive");
  const client = await requireClient(id);
  if (!client.taxIdEnc) throw new NotFoundError("Tax ID");
  await recordAudit({
    action: "client.taxid.reveal",
    actorId: s.userId,
    actorRole: s.role,
    entityType: "Client",
    entityId: id,
    clientId: id,
  });
  return decryptField(client.taxIdEnc);
}

/** Exact tax-ID lookup via the blind index (tax IDs never go in URLs or LIKE queries). */
export async function findClientIdByTaxId(ctx: AuthContext, taxId: string): Promise<string> {
  const s = staff(ctx);
  assertCan(s, "client:readSensitive");
  const client = await db.client.findFirst({ where: { taxIdHash: blindIndex(taxId) }, select: { id: true } });
  await recordAudit({
    action: "client.taxid.search",
    actorId: s.userId,
    actorRole: s.role,
    metadata: { found: Boolean(client) },
  });
  if (!client) throw new NotFoundError("Client");
  return client.id;
}

/** Options for client forms and filters. */
export async function getClientFormOptions(ctx: AuthContext) {
  const s = staff(ctx);
  assertCan(s, "client:read");
  const [jurisdictions, managers, tags] = await db.$transaction([
    db.jurisdiction.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, code: true, name: true, taxIdLabel: true },
    }),
    db.user.findMany({
      where: { isActive: true, role: { in: ["PARTNER", "PREPARER"] } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.tag.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, color: true } }),
  ]);
  return { jurisdictions, managers, tags };
}

// ───────────────────────── Writes ─────────────────────────

async function validateReferences(input: ClientInput, tx: DbTx) {
  const jurisdiction = await tx.jurisdiction.findUnique({ where: { id: input.jurisdictionId } });
  if (!jurisdiction || !jurisdiction.isActive) {
    throw new ValidationError("Please fix the highlighted fields.", {
      jurisdictionId: ["Choose a valid jurisdiction."],
    });
  }
  if (input.taxId) {
    const normalised = input.taxId.replace(/[\s-]/g, "");
    if (jurisdiction.taxIdPattern && !new RegExp(jurisdiction.taxIdPattern).test(normalised)) {
      throw new ValidationError("Please fix the highlighted fields.", {
        taxId: [`That doesn't look like a valid ${jurisdiction.taxIdLabel}.`],
      });
    }
  }
  if (input.managerId) {
    const manager = await tx.user.findFirst({
      where: { id: input.managerId, isActive: true, role: { in: ["PARTNER", "PREPARER"] } },
    });
    if (!manager)
      throw new ValidationError("Please fix the highlighted fields.", { managerId: ["Choose a valid manager."] });
  }
}

function toData(input: ClientInput) {
  const displayName =
    input.displayName ?? (input.type === "INDIVIDUAL" ? `${input.firstName} ${input.lastName}` : input.legalName!);
  return {
    status: input.status,
    displayName,
    firstName: input.type === "INDIVIDUAL" ? input.firstName : null,
    lastName: input.type === "INDIVIDUAL" ? input.lastName : null,
    dateOfBirth: input.dateOfBirth ? new Date(`${input.dateOfBirth}T00:00:00Z`) : null,
    legalName: input.legalName ?? null,
    registrationNumber: input.registrationNumber ?? null,
    jurisdictionId: input.jurisdictionId,
    fiscalYearEndMonth: input.fiscalYearEndMonth ?? null,
    fiscalYearEndDay: input.fiscalYearEndDay ?? null,
    managerId: input.managerId ?? null,
    archivedAt: input.status === "ARCHIVED" ? new Date() : null,
    ...contactData(input),
  };
}

function contactData(input: ContactInput) {
  return {
    email: input.email ?? null,
    phone: input.phone ?? null,
    addressLine1: input.addressLine1 ?? null,
    addressLine2: input.addressLine2 ?? null,
    city: input.city ?? null,
    region: input.region ?? null,
    postalCode: input.postalCode ?? null,
    country: input.country?.toUpperCase() ?? null,
  };
}

function taxIdData(taxId: string) {
  const normalised = taxId.replace(/[\s-]/g, "");
  return { taxIdEnc: encryptField(normalised), taxIdLast4: normalised.slice(-4), taxIdHash: blindIndex(normalised) };
}

async function assertTaxIdUnique(taxId: string, exceptClientId: string | undefined, tx: DbTx) {
  const clash = await tx.client.findFirst({
    where: { taxIdHash: blindIndex(taxId), ...(exceptClientId ? { id: { not: exceptClientId } } : {}) },
    select: { id: true },
  });
  if (clash) {
    throw new ValidationError("Please fix the highlighted fields.", {
      taxId: ["Another client already has this tax ID."],
    });
  }
}

function changedFields(before: Record<string, unknown>, after: Record<string, unknown>, fields: readonly string[]) {
  const norm = (v: unknown) => (v instanceof Date ? v.toISOString() : (v ?? null));
  return fields.filter((f) => norm(before[f]) !== norm(after[f]));
}

export async function createClient(ctx: AuthContext, input: ClientInput) {
  const s = staff(ctx);
  assertCan(s, "client:write");
  return db.$transaction(async (tx) => {
    await validateReferences(input, tx);
    if (input.taxId) await assertTaxIdUnique(input.taxId, undefined, tx);
    const client = await tx.client.create({
      data: { type: input.type, ...toData(input), ...(input.taxId ? taxIdData(input.taxId) : {}) },
    });
    await recordActivity(
      { clientId: client.id, actorId: s.userId, type: "client.created", summary: `${s.name} created this client` },
      tx,
    );
    await recordAudit(
      {
        action: "client.create",
        actorId: s.userId,
        actorRole: s.role,
        entityType: "Client",
        entityId: client.id,
        clientId: client.id,
      },
      { tx },
    );
    return { id: client.id };
  });
}

export async function updateClient(ctx: AuthContext, id: string, input: ClientInput) {
  const s = staff(ctx);
  assertCan(s, "client:write");
  return db.$transaction(async (tx) => {
    const before = await requireClient(id, tx);
    if (before.type !== input.type) {
      throw new ValidationError("Please fix the highlighted fields.", { type: ["The client type can't be changed."] });
    }
    await validateReferences(input, tx);
    if (input.taxId) await assertTaxIdUnique(input.taxId, id, tx);

    const data = toData(input);
    // Keep the original archive timestamp if the client stays archived.
    if (before.status === "ARCHIVED" && input.status === "ARCHIVED") data.archivedAt = before.archivedAt;
    const taxChanged = Boolean(input.taxId) && blindIndex(input.taxId!) !== before.taxIdHash;
    const changed = changedFields(before, data, TRACKED_FIELDS);
    if (taxChanged) changed.push("taxId");
    if (changed.length === 0) return { id, changed };

    await tx.client.update({ where: { id }, data: { ...data, ...(taxChanged ? taxIdData(input.taxId!) : {}) } });
    await recordActivity(
      {
        clientId: id,
        actorId: s.userId,
        type: "client.updated",
        summary: `${s.name} updated ${describe(changed)}`,
        metadata: { fields: changed },
      },
      tx,
    );
    await recordAudit(
      {
        action: "client.update",
        actorId: s.userId,
        actorRole: s.role,
        entityType: "Client",
        entityId: id,
        clientId: id,
        metadata: { fields: changed },
      },
      { tx },
    );
    return { id, changed };
  });
}

/** Contact-details-only edit (Admins). */
export async function updateClientContact(ctx: AuthContext, id: string, input: ContactInput) {
  const s = staff(ctx);
  assertCan(s, "client:writeContact");
  return db.$transaction(async (tx) => {
    const before = await requireClient(id, tx);
    const data = contactData(input);
    const changed = changedFields(before, data, CONTACT_FIELDS);
    if (changed.length === 0) return { id, changed };
    await tx.client.update({ where: { id }, data });
    await recordActivity(
      {
        clientId: id,
        actorId: s.userId,
        type: "client.updated",
        summary: `${s.name} updated ${describe(changed)}`,
        metadata: { fields: changed },
      },
      tx,
    );
    await recordAudit(
      {
        action: "client.update",
        actorId: s.userId,
        actorRole: s.role,
        entityType: "Client",
        entityId: id,
        clientId: id,
        metadata: { fields: changed },
      },
      { tx },
    );
    return { id, changed };
  });
}

export async function setClientArchived(ctx: AuthContext, id: string, archived: boolean) {
  const s = staff(ctx);
  assertCan(s, "client:write");
  await db.$transaction(async (tx) => {
    const before = await requireClient(id, tx);
    if ((before.status === "ARCHIVED") === archived) return;
    await tx.client.update({
      where: { id },
      data: archived ? { status: "ARCHIVED", archivedAt: new Date() } : { status: "ACTIVE", archivedAt: null },
    });
    const verb = archived ? "archived" : "restored";
    await recordActivity(
      { clientId: id, actorId: s.userId, type: `client.${verb}`, summary: `${s.name} ${verb} this client` },
      tx,
    );
    await recordAudit(
      {
        action: archived ? "client.archive" : "client.restore",
        actorId: s.userId,
        actorRole: s.role,
        entityType: "Client",
        entityId: id,
        clientId: id,
      },
      { tx },
    );
  });
}

const FIELD_LABELS: Record<string, string> = {
  displayName: "display name",
  firstName: "first name",
  lastName: "last name",
  dateOfBirth: "date of birth",
  legalName: "legal name",
  registrationNumber: "registration number",
  jurisdictionId: "jurisdiction",
  fiscalYearEndMonth: "fiscal year end",
  fiscalYearEndDay: "fiscal year end",
  managerId: "manager",
  taxId: "tax ID",
  addressLine1: "address",
  addressLine2: "address",
  postalCode: "postcode",
};

function fieldLabel(f: string) {
  return FIELD_LABELS[f] ?? f;
}

function describe(changed: string[]) {
  return [...new Set(changed.map(fieldLabel))].join(", ");
}
