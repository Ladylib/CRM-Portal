import { describe, expect, it } from "vitest";
import { listClientActivity } from "@/features/activity/server/service";
import { addNote, deleteNote, listNotes, toggleNotePin, updateNote } from "@/features/notes/server/service";
import { addRelationship, listRelationships, removeRelationship } from "@/features/relationships/server/service";
import { addTagToClient, removeTagFromClient } from "@/features/tags/server/service";
import { db } from "@/server/db";
import { ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { makeClient, makeStaff, uniq } from "./helpers";

describe("relationships", () => {
  it("records a director link and shows it from both sides with activity on both", async () => {
    const ctx = await makeStaff();
    const person = await makeClient({ type: "INDIVIDUAL" });
    const company = await makeClient({ type: "COMPANY" });
    await addRelationship(ctx, { fromClientId: person.id, toClientId: company.id, type: "DIRECTOR", notes: undefined });

    const fromSide = await listRelationships(ctx, person.id);
    expect(fromSide).toMatchObject([{ label: "Director of", other: { id: company.id } }]);
    const toSide = await listRelationships(ctx, company.id);
    expect(toSide).toMatchObject([{ label: "Director", other: { id: person.id } }]);

    for (const id of [person.id, company.id]) {
      expect((await listClientActivity(ctx, id)).map((a) => a.type)).toContain("relationship.added");
    }

    await removeRelationship(ctx, fromSide[0]!.id);
    expect(await listRelationships(ctx, company.id)).toEqual([]);
  });

  it("enforces type rules, no self-links and no duplicates (incl. reversed symmetric)", async () => {
    const ctx = await makeStaff();
    const a = await makeClient({ type: "INDIVIDUAL" });
    const b = await makeClient({ type: "INDIVIDUAL" });
    const trust = await makeClient({ type: "TRUST" });

    await expect(
      addRelationship(ctx, { fromClientId: a.id, toClientId: b.id, type: "DIRECTOR", notes: undefined }),
    ).rejects.toThrow(ValidationError);
    await expect(
      addRelationship(ctx, { fromClientId: a.id, toClientId: a.id, type: "SPOUSE", notes: undefined }),
    ).rejects.toThrow(/itself/);
    await expect(
      addRelationship(ctx, { fromClientId: trust.id, toClientId: a.id, type: "SPOUSE", notes: undefined }),
    ).rejects.toThrow(ValidationError);

    await addRelationship(ctx, { fromClientId: a.id, toClientId: b.id, type: "SPOUSE", notes: undefined });
    await expect(
      addRelationship(ctx, { fromClientId: b.id, toClientId: a.id, type: "SPOUSE", notes: undefined }),
    ).rejects.toThrow(/already exists/);

    // Non-symmetric reverse is a different relationship and is allowed
    await addRelationship(ctx, { fromClientId: a.id, toClientId: trust.id, type: "TRUSTEE", notes: undefined });
    await addRelationship(ctx, { fromClientId: b.id, toClientId: trust.id, type: "BENEFICIARY", notes: undefined });
    expect(await listRelationships(ctx, trust.id)).toHaveLength(2);
  });

  it("is read-only for admins", async () => {
    const admin = await makeStaff("ADMIN");
    const a = await makeClient();
    const b = await makeClient();
    expect(await listRelationships(admin, a.id)).toEqual([]);
    await expect(
      addRelationship(admin, { fromClientId: a.id, toClientId: b.id, type: "SPOUSE", notes: undefined }),
    ).rejects.toThrow(ForbiddenError);
  });
});

describe("tags", () => {
  it("creates tags on demand, reuses them case-insensitively, and is idempotent", async () => {
    const ctx = await makeStaff();
    const c1 = await makeClient();
    const c2 = await makeClient();
    const name = uniq("Vip");
    const { tagId } = await addTagToClient(ctx, c1.id, name);
    expect((await addTagToClient(ctx, c2.id, name.toUpperCase())).tagId).toBe(tagId);
    await addTagToClient(ctx, c1.id, name); // no duplicate link, no error
    expect(await db.clientTag.count({ where: { tagId } })).toBe(2);

    await removeTagFromClient(ctx, c1.id, tagId);
    await expect(removeTagFromClient(ctx, c1.id, tagId)).rejects.toThrow(NotFoundError);
    expect((await listClientActivity(ctx, c1.id)).map((a) => a.type)).toEqual(["tag.removed", "tag.added"]);
  });
});

describe("notes", () => {
  it("lists pinned first, lets only the author edit, and author or partner delete", async () => {
    const author = await makeStaff("PREPARER", "Author");
    const other = await makeStaff("PREPARER", "Other");
    const partner = await makeStaff("PARTNER", "Partner");
    const client = await makeClient();

    const n1 = await addNote(author, client.id, "first");
    const n2 = await addNote(author, client.id, "second");
    await toggleNotePin(other, n1.id);
    const list = await listNotes(other, client.id);
    expect(list.map((n) => n.id)).toEqual([n1.id, n2.id]);
    expect(list[0]).toMatchObject({ isPinned: true, canEdit: false, canDelete: false });

    await expect(updateNote(other, n1.id, "hijack")).rejects.toThrow(NotFoundError);
    await updateNote(author, n1.id, "first (edited)");
    await expect(deleteNote(other, n2.id)).rejects.toThrow(NotFoundError);
    await deleteNote(partner, n2.id);

    const after = await listNotes(author, client.id);
    expect(after.map((n) => n.body)).toEqual(["first (edited)"]);
    // Soft-deleted, so the record (and its audit trail) remain
    expect(await db.note.findUnique({ where: { id: n2.id } })).not.toBeNull();
  });

  it("note text never reaches the activity timeline or audit metadata", async () => {
    const ctx = await makeStaff();
    const client = await makeClient();
    const secret = uniq("confidential-");
    await addNote(ctx, client.id, secret);
    const activity = await listClientActivity(ctx, client.id);
    expect(JSON.stringify(activity)).not.toContain(secret);
    const audits = await db.auditLog.findMany({ where: { clientId: client.id } });
    expect(JSON.stringify(audits, (_k, v) => (typeof v === "bigint" ? String(v) : v))).not.toContain(secret);
  });

  it("is not available to admins", async () => {
    const admin = await makeStaff("ADMIN");
    const client = await makeClient();
    await expect(listNotes(admin, client.id)).rejects.toThrow(ForbiddenError);
    await expect(addNote(admin, client.id, "x")).rejects.toThrow(ForbiddenError);
  });
});
