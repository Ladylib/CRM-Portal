"use client";

import { useActionState, useState } from "react";
import { TextareaField } from "@/components/textarea-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ActionState } from "@/server/action";
import { deleteNoteAction, toggleNotePinAction, updateNoteAction } from "../server/actions";

export type NoteView = {
  id: string;
  body: string;
  isPinned: boolean;
  createdAt: Date;
  updatedAt: Date;
  author: { name: string };
  canEdit: boolean;
  canDelete: boolean;
};

const fmt = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

export function NoteItem({ note, clientId }: { note: NoteView; clientId: string }) {
  const [editing, setEditing] = useState(false);
  const [state, action, pending] = useActionState<ActionState, FormData>(
    async (prev, fd) => {
      const r = await updateNoteAction(clientId, prev, fd);
      if (r.status === "success") setEditing(false);
      return r;
    },
    { status: "idle" },
  );
  const edited = note.updatedAt.getTime() - note.createdAt.getTime() > 1000;

  return (
    <article className="grid gap-2 rounded-lg border p-3" aria-label={`Note by ${note.author.name}`}>
      <header className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <span className="font-medium text-foreground">{note.author.name}</span>
        <time dateTime={note.createdAt.toISOString()}>{fmt.format(note.createdAt)}</time>
        {edited && <span>(edited)</span>}
        {note.isPinned && <Badge variant="outline">Pinned</Badge>}
      </header>

      {editing ? (
        <form action={action} className="grid gap-2" noValidate>
          <input type="hidden" name="noteId" value={note.id} />
          <TextareaField
            label="Edit note"
            srOnlyLabel
            name="body"
            defaultValue={note.body}
            rows={4}
            autoFocus
            errors={state.status === "error" ? (state.fieldErrors?.body ?? [state.message]) : undefined}
          />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={pending}>
              Save
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <p className="whitespace-pre-wrap">{note.body}</p>
      )}

      {!editing && (
        <div className="flex gap-2">
          <form action={toggleNotePinAction}>
            <input type="hidden" name="noteId" value={note.id} />
            <input type="hidden" name="clientId" value={clientId} />
            <Button type="submit" size="sm" variant="ghost">
              {note.isPinned ? "Unpin" : "Pin"}
            </Button>
          </form>
          {note.canEdit && (
            <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(true)}>
              Edit
            </Button>
          )}
          {note.canDelete && (
            <form
              action={deleteNoteAction}
              onSubmit={(e) => {
                if (!confirm("Delete this note?")) e.preventDefault();
              }}
            >
              <input type="hidden" name="noteId" value={note.id} />
              <input type="hidden" name="clientId" value={clientId} />
              <Button type="submit" size="sm" variant="ghost">
                Delete
              </Button>
            </form>
          )}
        </div>
      )}
    </article>
  );
}
