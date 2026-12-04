"use client";

import { useActionState, useState } from "react";
import { FormField } from "@/components/form-field";
import { FormMessage } from "@/components/form-message";
import { SelectField } from "@/components/select-field";
import { TextareaField } from "@/components/textarea-field";
import { Button } from "@/components/ui/button";
import type { ExtensionStatus } from "@/generated/prisma/enums";
import { toIsoDate } from "@/lib/dates";
import type { ActionState } from "@/server/action";
import { DEADLINE_KIND_LABEL, DEADLINE_KINDS, EXTENSION_STATUS_LABEL, EXTENSION_STATUSES } from "../schemas";
import { addDeadlineAction, saveExtensionAction } from "../server/actions";

export function AddDeadlineForm({ engagementId }: { engagementId: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(addDeadlineAction, { status: "idle" });
  const fe = state.status === "error" ? state.fieldErrors : undefined;
  const v = (k: string) => (state.status === "error" ? (state.values?.[k] ?? "") : "");
  return (
    // React resets the fields after a successful action; errors redisplay the submitted values.
    <form action={action} className="grid gap-3" noValidate>
      <input type="hidden" name="engagementId" value={engagementId} />
      <div className="grid gap-3 sm:grid-cols-3">
        <FormField
          label="Deadline name"
          name="name"
          maxLength={120}
          defaultValue={v("name")}
          required
          errors={fe?.name}
        />
        <SelectField
          label="Type"
          name="kind"
          options={DEADLINE_KINDS.map((k) => ({ value: k, label: DEADLINE_KIND_LABEL[k] }))}
          defaultValue={v("kind") || "OTHER"}
          errors={fe?.kind}
        />
        <FormField
          label="Due date"
          name="dueDate"
          type="date"
          defaultValue={v("dueDate")}
          required
          errors={fe?.dueDate}
        />
      </div>
      <FormMessage state={state} />
      <Button type="submit" variant="outline" disabled={pending} className="justify-self-start">
        Add deadline
      </Button>
    </form>
  );
}

type ExtensionProps = {
  engagementId: string;
  deadlineId: string;
  deadlineName: string;
  extension: {
    id: string;
    status: ExtensionStatus;
    newDueDate: Date | null;
    reference: string | null;
    notes: string | null;
  } | null;
  suggestedDate: Date | null;
};

export function ExtensionForm({ engagementId, deadlineId, deadlineName, extension, suggestedDate }: ExtensionProps) {
  const [state, action, pending] = useActionState<ActionState, FormData>(
    saveExtensionAction.bind(null, { engagementId, deadlineId, extensionId: extension?.id }),
    { status: "idle" },
  );
  const fe = state.status === "error" ? state.fieldErrors : undefined;
  const sub = state.status === "error" ? state.values : undefined;
  const [status, setStatus] = useState<ExtensionStatus>(
    (sub?.status as ExtensionStatus) ?? extension?.status ?? "PLANNED",
  );
  const date = extension?.newDueDate ?? suggestedDate;
  const idBase = `ext-${deadlineId}`;
  return (
    <form action={action} className="grid gap-3" noValidate aria-label={`Extension for ${deadlineName}`}>
      <div className="grid gap-3 sm:grid-cols-3">
        <SelectField
          id={`${idBase}-status`}
          label="Extension status"
          name="status"
          value={status}
          onChange={(e) => setStatus(e.target.value as ExtensionStatus)}
          options={EXTENSION_STATUSES.map((s) => ({ value: s, label: EXTENSION_STATUS_LABEL[s] }))}
          errors={fe?.status}
        />
        <FormField
          id={`${idBase}-date`}
          label={status === "GRANTED" ? "New due date" : "New due date (if known)"}
          name="newDueDate"
          type="date"
          defaultValue={sub?.newDueDate ?? (date ? toIsoDate(date) : "")}
          required={status === "GRANTED"}
          errors={fe?.newDueDate}
        />
        <FormField
          id={`${idBase}-ref`}
          label="Reference"
          name="reference"
          maxLength={100}
          autoComplete="off"
          defaultValue={sub?.reference ?? extension?.reference ?? ""}
          errors={fe?.reference}
        />
      </div>
      <TextareaField
        id={`${idBase}-notes`}
        label="Notes"
        name="notes"
        rows={2}
        maxLength={1000}
        defaultValue={sub?.notes ?? extension?.notes ?? ""}
        errors={fe?.notes}
      />
      <FormMessage state={state} />
      <Button type="submit" variant="outline" size="sm" disabled={pending} className="justify-self-start">
        {extension ? "Update extension" : "Record extension"}
      </Button>
    </form>
  );
}
