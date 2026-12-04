"use client";

import { useActionState, useId } from "react";
import { FormField } from "@/components/form-field";
import { FormMessage } from "@/components/form-message";
import { SelectField } from "@/components/select-field";
import { Button } from "@/components/ui/button";
import type { ActionState } from "@/server/action";
import { requestSignatureAction, signAction } from "../server/actions";

export function RequestSignatureForm({
  engagementId,
  documents,
  signers,
}: {
  engagementId: string;
  documents: { id: string; originalName: string }[];
  signers: { id: string; name: string; email: string }[];
}) {
  const [state, action, pending] = useActionState<ActionState, FormData>(
    requestSignatureAction.bind(null, engagementId),
    { status: "idle" },
  );
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  if (signers.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        Nobody has portal access to this client yet. Invite someone from the client&apos;s page first.
      </p>
    );
  }
  if (documents.length === 0) {
    return <p className="text-muted-foreground text-sm">Upload the document to sign (for example the return) first.</p>;
  }
  return (
    <form action={action} className="grid gap-3" noValidate>
      <FormMessage state={state} />
      <SelectField
        label="Document"
        name="documentId"
        placeholder="Choose…"
        options={documents.map((d) => ({ value: d.id, label: d.originalName }))}
        errors={errors?.documentId}
        required
      />
      <SelectField
        label="Signer"
        name="signerUserId"
        placeholder="Choose…"
        options={signers.map((s) => ({ value: s.id, label: `${s.name} (${s.email})` }))}
        errors={errors?.signerUserId}
        required
      />
      <Button type="submit" disabled={pending} className="justify-self-start">
        {pending ? "Sending…" : "Send for signature"}
      </Button>
    </form>
  );
}

/** Embedded signing (stub provider): explicit consent plus typed name. */
export function SignForm({ signatureRequestId, signerName }: { signatureRequestId: string; signerName: string }) {
  const id = useId();
  const [state, action, pending] = useActionState<ActionState, FormData>(signAction.bind(null, signatureRequestId), {
    status: "idle",
  });
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  return (
    <form action={action} className="grid gap-4" noValidate>
      {state.status === "error" && !errors?.typedName && !errors?.agree && <FormMessage state={state} />}
      <div className="grid gap-1">
        <div className="flex items-start gap-2">
          <input
            id={`${id}-agree`}
            name="agree"
            type="checkbox"
            className="mt-0.5 size-4"
            aria-invalid={errors?.agree ? true : undefined}
            aria-describedby={errors?.agree ? `${id}-agree-error` : undefined}
          />
          <label htmlFor={`${id}-agree`} className="text-sm">
            I have read the document and agree to sign it electronically. My electronic signature is as valid as a
            handwritten one.
          </label>
        </div>
        {errors?.agree && (
          <p id={`${id}-agree-error`} className="text-destructive text-sm font-medium">
            {errors.agree.join(" ")}
          </p>
        )}
      </div>
      <FormField
        label="Type your full name to sign"
        name="typedName"
        autoComplete="name"
        hint={`As shown on your account: ${signerName}`}
        defaultValue={state.status === "error" ? state.values?.typedName : ""}
        errors={errors?.typedName}
        required
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" name="decision" value="SIGNED" disabled={pending}>
          {pending ? "Saving…" : "Sign"}
        </Button>
        <Button type="submit" name="decision" value="DECLINED" variant="outline" disabled={pending}>
          Decline
        </Button>
      </div>
    </form>
  );
}
