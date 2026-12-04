"use client";

import { useActionState, useId, useState } from "react";
import { FormMessage } from "@/components/form-message";
import { selectClass } from "@/components/select-field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { ActionState } from "@/server/action";
import { reviewItemAction } from "../server/actions";

const OPTIONS = [
  { value: "ACCEPTED", label: "Accept" },
  { value: "REJECTED", label: "Ask for another upload" },
  { value: "NOT_APPLICABLE", label: "Not needed" },
  { value: "PENDING", label: "Reset to waiting" },
] as const;

export function ReviewItemForm({
  engagementId,
  itemId,
  itemLabel,
  hasUpload,
}: {
  engagementId: string;
  itemId: string;
  itemLabel: string;
  hasUpload: boolean;
}) {
  const id = useId();
  const options = OPTIONS.filter((o) => hasUpload || o.value !== "ACCEPTED");
  const [choice, setChoice] = useState<string>(options[0]!.value);
  const [state, action, pending] = useActionState<ActionState, FormData>(reviewItemAction.bind(null, engagementId), {
    status: "idle",
  });
  const noteError = state.status === "error" ? state.fieldErrors?.reviewNote : undefined;

  return (
    <form action={action} className="grid gap-2" noValidate>
      <input type="hidden" name="itemId" value={itemId} />
      <div className="flex flex-wrap items-end gap-2">
        <div className="grid gap-1">
          <Label htmlFor={`${id}-status`} className="text-xs">
            Review {itemLabel}
          </Label>
          <select
            id={`${id}-status`}
            name="status"
            value={choice}
            onChange={(e) => setChoice(e.target.value)}
            className={selectClass}
          >
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        {choice === "REJECTED" && (
          <div className="grid min-w-48 flex-1 gap-1">
            <Label htmlFor={`${id}-note`} className="text-xs">
              What&apos;s wrong (shown to the client)
            </Label>
            <input
              id={`${id}-note`}
              name="reviewNote"
              maxLength={500}
              aria-invalid={noteError ? true : undefined}
              aria-describedby={noteError ? `${id}-note-error` : undefined}
              className={selectClass}
            />
          </div>
        )}
        <Button type="submit" size="sm" variant="outline" disabled={pending}>
          Save
        </Button>
      </div>
      {noteError ? (
        <p id={`${id}-note-error`} className="text-destructive text-sm font-medium">
          {noteError.join(" ")}
        </p>
      ) : (
        state.status === "error" && <FormMessage state={state} />
      )}
    </form>
  );
}
