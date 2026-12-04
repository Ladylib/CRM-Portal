"use client";

import { useActionState, useId, useState } from "react";
import { FormMessage } from "@/components/form-message";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { selectClass } from "@/components/select-field";
import type { ActionState } from "@/server/action";
import { ACCEPT_ATTRIBUTE, ALLOWED_TYPES_LABEL, MAX_UPLOAD_LABEL } from "../file-types";
import { uploadDocumentAction } from "../server/actions";

type Props = {
  /** Visible label of the file input, e.g. "Upload P60". */
  label: string;
  requestItemId?: string;
  engagementId?: string;
  clientId?: string;
  /** Category choice for uploads that aren't against a request item. */
  categories?: { id: string; name: string }[];
  /** Staff only: share with the client straight away. */
  showVisibility?: boolean;
  submitLabel?: string;
};

export function UploadForm({
  label,
  requestItemId,
  engagementId,
  clientId,
  categories,
  showVisibility,
  submitLabel = "Upload",
}: Props) {
  const id = useId();
  // A new key clears the file input after each successful upload.
  const [round, setRound] = useState(0);
  const [state, action, pending] = useActionState<ActionState, FormData>(
    async (prev, fd) => {
      const r = await uploadDocumentAction(prev, fd);
      if (r.status === "success") setRound((n) => n + 1);
      return r;
    },
    { status: "idle" },
  );
  const fileErrors = state.status === "error" ? state.fieldErrors?.file : undefined;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;

  return (
    <form action={action} className="grid gap-2" noValidate>
      {requestItemId && <input type="hidden" name="requestItemId" value={requestItemId} />}
      {engagementId && <input type="hidden" name="engagementId" value={engagementId} />}
      {clientId && <input type="hidden" name="clientId" value={clientId} />}
      <div className="flex flex-wrap items-end gap-3">
        {categories && (
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-category`}>Category</Label>
            <select
              id={`${id}-category`}
              name="categoryId"
              required
              defaultValue=""
              aria-invalid={state.status === "error" && !!state.fieldErrors?.categoryId ? true : undefined}
              className={selectClass}
            >
              <option value="" disabled>
                Choose…
              </option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="grid min-w-0 flex-1 gap-1.5">
          <Label htmlFor={`${id}-file`}>{label}</Label>
          <input
            key={round}
            id={`${id}-file`}
            name="file"
            type="file"
            required
            accept={ACCEPT_ATTRIBUTE}
            aria-describedby={[hintId, fileErrors ? errorId : ""].filter(Boolean).join(" ")}
            aria-invalid={fileErrors ? true : undefined}
            className="file:bg-muted file:text-foreground text-sm file:mr-3 file:rounded-md file:border-0 file:px-3 file:py-1.5 focus-visible:outline-2 focus-visible:outline-offset-2"
          />
        </div>
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Uploading…" : submitLabel}
        </Button>
      </div>
      {showVisibility && (
        <div className="flex items-center gap-2">
          <input id={`${id}-visible`} name="visibleToClient" type="checkbox" className="size-4" />
          <Label htmlFor={`${id}-visible`}>Share with the client</Label>
        </div>
      )}
      <p id={hintId} className="text-muted-foreground text-xs">
        {ALLOWED_TYPES_LABEL}, up to {MAX_UPLOAD_LABEL}.
      </p>
      {fileErrors ? (
        <p id={errorId} className="text-destructive text-sm font-medium">
          {fileErrors.join(" ")}
        </p>
      ) : (
        <FormMessage state={state} />
      )}
    </form>
  );
}
