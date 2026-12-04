import "server-only";
import { recordActivity } from "@/features/activity/server/service";
import { recordAudit } from "@/features/audit/server/audit";
import { assertCan, assertStaff, type AuthContext, type StaffContext } from "@/server/authz/guards";
import { db } from "@/server/db";
import { NotFoundError } from "@/server/errors";

/**
 * Internal staff notes. Readable/writable by roles with client:write (Partner, Preparer);
 * Admins (contact-only access) and clients never see them.
 */
function notesCtx(ctx: AuthContext): StaffContext {
  assertStaff(ctx);
  assertCan(ctx, "client:write");
  return ctx;
}

export async function listNotes(ctx: AuthContext, clientId: string) {
  const s = notesCtx(ctx);
  const notes = await db.note.findMany({
    where: { clientId, deletedAt: null },
    orderBy: [{ isPinned: "desc" }, { createdAt: "desc" }],
    take: 200,
    select: {
      id: true,
      body: true,
      isPinned: true,
      createdAt: true,
      updatedAt: true,
      authorId: true,
      author: { select: { name: true } },
    },
  });
  return notes.map((n) => ({
    ...n,
    canEdit: n.authorId === s.userId,
    canDelete: n.authorId === s.userId || s.role === "PARTNER",
  }));
}

export async function addNote(ctx: AuthContext, clientId: string, body: string) {
  const s = notesCtx(ctx);
  return db.$transaction(async (tx) => {
    const client = await tx.client.findUnique({ where: { id: clientId }, select: { id: true } });
    if (!client) throw new NotFoundError("Client");
    const note = await tx.note.create({ data: { clientId, authorId: s.userId, body } });
    await recordActivity({ clientId, actorId: s.userId, type: "note.added", summary: `${s.name} added a note` }, tx);
    await recordAudit(
      { action: "note.create", actorId: s.userId, actorRole: s.role, entityType: "Note", entityId: note.id, clientId },
      { tx },
    );
    return { id: note.id };
  });
}

async function requireNote(id: string) {
  const note = await db.note.findUnique({ where: { id } });
  if (!note || note.deletedAt) throw new NotFoundError("Note");
  return note;
}

/** Only the author can edit their note. */
export async function updateNote(ctx: AuthContext, noteId: string, body: string) {
  const s = notesCtx(ctx);
  const note = await requireNote(noteId);
  if (note.authorId !== s.userId) throw new NotFoundError("Note");
  await db.note.update({ where: { id: noteId }, data: { body } });
  await recordAudit({
    action: "note.update",
    actorId: s.userId,
    actorRole: s.role,
    entityType: "Note",
    entityId: noteId,
    clientId: note.clientId,
  });
}

/** Soft delete; author or a partner. */
export async function deleteNote(ctx: AuthContext, noteId: string) {
  const s = notesCtx(ctx);
  const note = await requireNote(noteId);
  if (note.authorId !== s.userId && s.role !== "PARTNER") throw new NotFoundError("Note");
  await db.$transaction(async (tx) => {
    await tx.note.update({ where: { id: noteId }, data: { deletedAt: new Date() } });
    await recordActivity(
      { clientId: note.clientId, actorId: s.userId, type: "note.deleted", summary: `${s.name} deleted a note` },
      tx,
    );
    await recordAudit(
      {
        action: "note.delete",
        actorId: s.userId,
        actorRole: s.role,
        entityType: "Note",
        entityId: noteId,
        clientId: note.clientId,
      },
      { tx },
    );
  });
}

export async function toggleNotePin(ctx: AuthContext, noteId: string) {
  const s = notesCtx(ctx);
  const note = await requireNote(noteId);
  await db.note.update({ where: { id: noteId }, data: { isPinned: !note.isPinned } });
  await recordAudit({
    action: note.isPinned ? "note.unpin" : "note.pin",
    actorId: s.userId,
    actorRole: s.role,
    entityType: "Note",
    entityId: noteId,
    clientId: note.clientId,
  });
}
