"use client";

import { useActionState, useState } from "react";
import { FormField } from "@/components/form-field";
import { FormMessage } from "@/components/form-message";
import { TextareaField } from "@/components/textarea-field";
import { Button } from "@/components/ui/button";
import type { ActionState } from "@/server/action";
import { MESSAGE_MAX } from "../schemas";
import { replyAction, startThreadAction } from "../server/actions";

export function NewThreadForm({ engagementId }: { engagementId: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(startThreadAction.bind(null, engagementId), {
    status: "idle",
  });
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;
  return (
    <form action={action} className="grid gap-3" noValidate>
      {state.status === "error" && !errors?.subject && !errors?.body && <FormMessage state={state} />}
      <FormField
        label="Subject"
        name="subject"
        required
        maxLength={150}
        defaultValue={values?.subject}
        errors={errors?.subject}
      />
      <TextareaField
        label="Message"
        name="body"
        rows={4}
        required
        maxLength={MESSAGE_MAX}
        defaultValue={values?.body}
        errors={errors?.body}
      />
      <Button type="submit" disabled={pending} className="justify-self-start">
        {pending ? "Sending…" : "Send message"}
      </Button>
    </form>
  );
}

export function ReplyForm({ engagementId, threadId }: { engagementId: string; threadId: string }) {
  const [round, setRound] = useState(0);
  const [state, action, pending] = useActionState<ActionState, FormData>(
    async (prev, fd) => {
      const r = await replyAction({ engagementId, threadId }, prev, fd);
      if (r.status === "success") setRound((n) => n + 1);
      return r;
    },
    { status: "idle" },
  );
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  return (
    <form action={action} className="grid gap-2" noValidate>
      <TextareaField
        key={round}
        label="Reply"
        name="body"
        rows={3}
        required
        maxLength={MESSAGE_MAX}
        defaultValue={state.status === "error" ? state.values?.body : ""}
        errors={errors?.body}
      />
      {state.status === "error" && !errors?.body && <FormMessage state={state} />}
      {state.status === "success" && (
        <p role="status" className="sr-only">
          {state.message}
        </p>
      )}
      <Button type="submit" disabled={pending} className="justify-self-start">
        {pending ? "Sending…" : "Send reply"}
      </Button>
    </form>
  );
}
