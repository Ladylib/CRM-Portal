import { describe, expect, it } from "vitest";
import { ClientInputSchema, ClientListQuerySchema, type ClientInput } from "@/features/clients/schemas";
import {
  createClient,
  findClientIdByTaxId,
  getClientProfile,
  listClients,
  revealTaxId,
  setClientArchived,
  updateClient,
  updateClientContact,
} from "@/features/clients/server/service";
import { listClientActivity } from "@/features/activity/server/service";
import { addTagToClient } from "@/features/tags/server/service";
import { db } from "@/server/db";
import { ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { gbJurisdictionId, makeStaff, randomUtr, uniq } from "./helpers";

async function individual(overrides: Record<string, unknown> = {}): Promise<ClientInput> {
  return ClientInputSchema.parse({
    type: "INDIVIDUAL",
    firstName: uniq("Ada"),
    lastName: "Lovelace",
    jurisdictionId: await gbJurisdictionId(),
    ...overrides,
  });
}

describe("createClient", () => {
  it("stores the tax ID encrypted, with last 4 and a blind index, and never returns it in the profile", async () => {
    const ctx = await makeStaff("PREPARER");
    const utr = randomUtr();
    const { id } = await createClient(ctx, await individual({ taxId: `${utr.slice(0, 5)} ${utr.slice(5)}` }));

    const row = await db.client.findUniqueOrThrow({ where: { id } });
    expect(row.taxIdEnc).toBeTruthy();
    expect(row.taxIdEnc).not.toContain(utr);
    expect(row.taxIdLast4).toBe(utr.slice(-4));

    const profile = await getClientProfile(ctx, id);
    expect(profile).not.toHaveProperty("taxIdEnc");
    expect(profile).not.toHaveProperty("taxIdHash");
    expect(JSON.stringify(profile)).not.toContain(utr);
    expect(profile.hasTaxId).toBe(true);
  });

  it("derives the display name and records activity + audit", async () => {
    const ctx = await makeStaff("PARTNER", "Pat");
    const input = await individual();
    const { id } = await createClient(ctx, input);
    const profile = await getClientProfile(ctx, id);
    expect(profile.displayName).toBe(`${input.firstName} Lovelace`);
    const activity = await listClientActivity(ctx, id);
    expect(activity.map((a) => a.type)).toEqual(["client.created"]);
    expect(await db.auditLog.count({ where: { action: "client.create", entityId: id } })).toBe(1);
  });

  it("validates the tax ID against the jurisdiction's pattern (data-driven)", async () => {
    const ctx = await makeStaff();
    await expect(createClient(ctx, await individual({ taxId: "12AB" }))).rejects.toMatchObject({
      fieldErrors: { taxId: [expect.stringContaining("UTR")] },
    });
  });

  it("rejects a tax ID already used by another client", async () => {
    const ctx = await makeStaff();
    const utr = randomUtr();
    await createClient(ctx, await individual({ taxId: utr }));
    await expect(createClient(ctx, await individual({ taxId: utr }))).rejects.toThrow(ValidationError);
  });

  it("rejects unknown jurisdictions and non-staff managers", async () => {
    const ctx = await makeStaff();
    const admin = await makeStaff("ADMIN");
    await expect(createClient(ctx, await individual({ jurisdictionId: "cmaaaaaaaaaaaaaaaaaaaaaaa" }))).rejects.toThrow(
      ValidationError,
    );
    await expect(createClient(ctx, await individual({ managerId: admin.userId }))).rejects.toThrow(ValidationError);
  });

  it("is forbidden for admins (contact-only role)", async () => {
    const admin = await makeStaff("ADMIN");
    await expect(createClient(admin, await individual())).rejects.toThrow(ForbiddenError);
  });
});

describe("updateClient", () => {
  it("tracks changed field names (not values), keeps the tax ID when blank, rejects type changes", async () => {
    const ctx = await makeStaff();
    const utr = randomUtr();
    const input = await individual({ taxId: utr });
    const { id } = await createClient(ctx, input);

    const result = await updateClient(ctx, id, { ...input, taxId: undefined, phone: "01234 567890", city: "Leeds" });
    expect(result.changed.sort()).toEqual(["city", "phone"]);
    expect((await db.client.findUniqueOrThrow({ where: { id } })).taxIdLast4).toBe(utr.slice(-4));

    const audit = await db.auditLog.findFirstOrThrow({ where: { action: "client.update", entityId: id } });
    expect(audit.metadata).toEqual({ fields: expect.arrayContaining(["phone", "city"]) });
    expect(JSON.stringify(audit.metadata)).not.toContain("Leeds");

    await expect(updateClient(ctx, id, { ...input, type: "COMPANY", legalName: "X Ltd" })).rejects.toMatchObject({
      fieldErrors: { type: [expect.stringContaining("can't be changed")] },
    });
  });

  it("records a tax ID change without storing the value in activity", async () => {
    const ctx = await makeStaff();
    const input = await individual({ taxId: randomUtr() });
    const { id } = await createClient(ctx, input);
    const next = randomUtr();
    const r = await updateClient(ctx, id, { ...input, taxId: next });
    expect(r.changed).toEqual(["taxId"]);
    const activity = await listClientActivity(ctx, id);
    expect(activity[0]!.summary).toContain("tax ID");
    expect(activity[0]!.summary).not.toContain(next);
  });

  it("is a no-op when nothing changed", async () => {
    const ctx = await makeStaff();
    const input = await individual();
    const { id } = await createClient(ctx, input);
    expect((await updateClient(ctx, id, input)).changed).toEqual([]);
  });
});

describe("contact-only updates (Admin)", () => {
  it("lets admins edit contact details but nothing else", async () => {
    const prep = await makeStaff();
    const admin = await makeStaff("ADMIN");
    const input = await individual();
    const { id } = await createClient(prep, input);

    await updateClientContact(admin, id, {
      email: "new@example.test",
      phone: undefined,
      addressLine1: undefined,
      addressLine2: undefined,
      city: undefined,
      region: undefined,
      postalCode: undefined,
      country: undefined,
    });
    expect((await db.client.findUniqueOrThrow({ where: { id } })).email).toBe("new@example.test");

    await expect(updateClient(admin, id, { ...input, firstName: "Changed" })).rejects.toThrow(ForbiddenError);
    await expect(setClientArchived(admin, id, true)).rejects.toThrow(ForbiddenError);
  });
});

describe("tax ID access", () => {
  it("reveals for preparers (audited) but not for admins", async () => {
    const prep = await makeStaff();
    const admin = await makeStaff("ADMIN");
    const utr = randomUtr();
    const { id } = await createClient(prep, await individual({ taxId: utr }));

    expect(await revealTaxId(prep, id)).toBe(utr);
    const audit = await db.auditLog.findFirstOrThrow({ where: { action: "client.taxid.reveal", entityId: id } });
    expect(audit.actorId).toBe(prep.userId);
    expect(JSON.stringify(audit, (_k, v: unknown) => (typeof v === "bigint" ? String(v) : v))).not.toContain(utr);

    await expect(revealTaxId(admin, id)).rejects.toThrow(ForbiddenError);
  });

  it("finds a client by exact tax ID via the blind index, ignoring spacing", async () => {
    const prep = await makeStaff();
    const utr = randomUtr();
    const { id } = await createClient(prep, await individual({ taxId: utr }));
    expect(await findClientIdByTaxId(prep, `${utr.slice(0, 3)} ${utr.slice(3)}`)).toBe(id);
    await expect(findClientIdByTaxId(prep, utr.slice(0, 9) + "0")).rejects.toThrow(NotFoundError);
  });
});

describe("listClients", () => {
  it("searches name/email case-insensitively, filters by type and tag, paginates, hides archived", async () => {
    const ctx = await makeStaff();
    const marker = uniq("Zq");
    const jid = await gbJurisdictionId();
    const a = await createClient(ctx, await individual({ firstName: marker, lastName: "Alpha" }));
    const b = await createClient(
      ctx,
      ClientInputSchema.parse({
        type: "COMPANY",
        legalName: `${marker} Holdings Ltd`,
        fiscalYearEndMonth: "3",
        fiscalYearEndDay: "31",
        jurisdictionId: jid,
      }),
    );
    const archived = await createClient(ctx, await individual({ firstName: marker, lastName: "Gone" }));
    await setClientArchived(ctx, archived.id, true);

    const q = (extra: Record<string, unknown> = {}) =>
      ClientListQuerySchema.parse({ q: marker.toLowerCase(), ...extra });

    const all = await listClients(ctx, q());
    expect(all.items.map((c) => c.id).sort()).toEqual([a.id, b.id].sort());

    expect((await listClients(ctx, q({ type: "COMPANY" }))).items.map((c) => c.id)).toEqual([b.id]);
    expect((await listClients(ctx, q({ status: "ARCHIVED" }))).items.map((c) => c.id)).toEqual([archived.id]);

    const { tagId } = await addTagToClient(ctx, a.id, uniq("tag"));
    expect((await listClients(ctx, q({ tagId }))).items.map((c) => c.id)).toEqual([a.id]);

    // Invalid filter values are ignored rather than erroring
    expect(ClientListQuerySchema.parse({ type: "NOPE", page: "-3" })).toMatchObject({ type: undefined, page: 1 });
  });
});

describe("archive", () => {
  it("archives and restores with activity", async () => {
    const ctx = await makeStaff();
    const { id } = await createClient(ctx, await individual());
    await setClientArchived(ctx, id, true);
    expect((await db.client.findUniqueOrThrow({ where: { id } })).archivedAt).not.toBeNull();
    await setClientArchived(ctx, id, false);
    const row = await db.client.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe("ACTIVE");
    expect(row.archivedAt).toBeNull();
    const types = (await listClientActivity(ctx, id)).map((a) => a.type);
    expect(types).toEqual(expect.arrayContaining(["client.archived", "client.restored"]));
  });
});
