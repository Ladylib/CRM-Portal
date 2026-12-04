"use client";

import { useActionState } from "react";
import { FormMessage } from "@/components/form-message";
import { TextareaField } from "@/components/textarea-field";
import { Button } from "@/components/ui/button";
import type { ActionState } from "@/server/action";
import { addNoteAction } from "../server/actions";

export function NoteForm({ clientId }: { clientId: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(addNoteAction, { status: "idle" });
  return (
    <form action={action} className="grid gap-2" noValidate>
      <input type="hidden" name="clientId" value={clientId} />
      <TextareaField
        label="New note"
        name="body"
        rows={3}
        maxLength={10_000}
        defaultValue={state.status === "error" ? (state.values?.body ?? "") : ""}
        errors={state.status === "error" ? state.fieldErrors?.body : undefined}
      />
      {state.status === "error" && !state.fieldErrors?.body && <FormMessage state={state} />}
      <Button type="submit" disabled={pending} className="justify-self-start">
        {pending ? "Saving…" : "Add note"}
      </Button>
    </form>
  );
}
