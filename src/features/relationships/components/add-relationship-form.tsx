"use client";

import { useActionState } from "react";
import { FormMessage } from "@/components/form-message";
import { SelectField } from "@/components/select-field";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import type { ActionState } from "@/server/action";
import { RELATIONSHIP_LABELS, RELATIONSHIP_TYPES } from "../schemas";
import { addRelationshipAction } from "../server/actions";

export function AddRelationshipForm({
  clientId,
  clientName,
  candidates,
}: {
  clientId: string;
  clientName: string;
  candidates: Array<{ id: string; displayName: string; type: string }>;
}) {
  const [state, action, pending] = useActionState<ActionState, FormData>(addRelationshipAction, { status: "idle" });
  const fe = state.status === "error" ? state.fieldErrors : undefined;
  const submitted = state.status === "error" ? state.values : undefined;
  return (
    <form action={action} className="grid gap-3" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="fromClientId" value={clientId} />
      <p className="text-sm">{clientName}</p>
      <SelectField
        label="Relationship"
        name="type"
        defaultValue={submitted?.type}
        options={RELATIONSHIP_TYPES.map((t) => ({ value: t, label: RELATIONSHIP_LABELS[t].option }))}
        errors={fe?.type}
      />
      <SelectField
        label="Related client"
        name="toClientId"
        defaultValue={submitted?.toClientId ?? ""}
        placeholder="Choose a client"
        options={candidates.map((c) => ({ value: c.id, label: `${c.displayName} (${c.type.toLowerCase()})` }))}
        errors={fe?.toClientId}
      />
      <FormField
        label="Notes (optional)"
        name="notes"
        maxLength={500}
        defaultValue={submitted?.notes ?? ""}
        errors={fe?.notes}
      />
      <Button type="submit" variant="outline" disabled={pending} className="justify-self-start">
        {pending ? "Adding…" : "Add relationship"}
      </Button>
    </form>
  );
}
