"use client";

import { useActionState } from "react";
import { FormField } from "@/components/form-field";
import { FormMessage } from "@/components/form-message";
import { selectClass } from "@/components/select-field";
import { TextareaField } from "@/components/textarea-field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { EngagementStatus } from "@/generated/prisma/enums";
import type { ActionState } from "@/server/action";
import { changeStatusAction } from "../server/actions";
import { checkTransition, describeTransition, ENGAGEMENT_STATUSES, STATUS_LABEL, statusIndex } from "../workflow";

const FORWARD_LABEL: Partial<Record<EngagementStatus, string>> = {
  IN_PREPARATION: "Start preparation",
  IN_REVIEW: "Sign off as preparer",
  READY_TO_SIGN: "Approve review",
  FILED: "Mark as filed",
  CLOSED: "Close job",
};

type Props = {
  engagementId: string;
  status: EngagementStatus;
  preparedById: string | null;
  reviewedById: string | null;
  userId: string;
  canSignoff: boolean;
};

/** Next step (with sign-off rules explained) and moving back. Server re-checks everything. */
export function StatusActions({ engagementId, status, preparedById, reviewedById, userId, canSignoff }: Props) {
  const [fwdState, forward, fwdPending] = useActionState<ActionState, FormData>(changeStatusAction, { status: "idle" });
  const [backState, back, backPending] = useActionState<ActionState, FormData>(changeStatusAction, { status: "idle" });
  const state = { status, preparedById, reviewedById };

  const next = ENGAGEMENT_STATUSES[statusIndex(status) + 1];
  const nextCheck = next ? checkTransition(state, next, userId) : null;
  const blockedBySignoff = nextCheck?.ok && nextCheck.requiresSignoffPermission && !canSignoff;
  const backTargets = ENGAGEMENT_STATUSES.filter(
    (s) => checkTransition(state, s, userId).ok && statusIndex(s) < statusIndex(status),
  );

  return (
    <div className="grid gap-6">
      {next && nextCheck && (
        <form action={forward} className="grid gap-3">
          <input type="hidden" name="engagementId" value={engagementId} />
          <input type="hidden" name="from" value={status} />
          <input type="hidden" name="to" value={next} />
          <h3 className="text-sm font-semibold">Next step: {STATUS_LABEL[next]}</h3>
          {!nextCheck.ok ? (
            <p className="text-muted-foreground text-sm">{nextCheck.reason}</p>
          ) : blockedBySignoff ? (
            <p className="text-muted-foreground text-sm">Only partners and preparers can sign off or file jobs.</p>
          ) : (
            <>
              <p className="text-muted-foreground text-sm">{describeTransition(nextCheck.effects, next)}</p>
              {next === "FILED" && (
                <FormField
                  label="Filing reference (optional)"
                  name="filingReference"
                  maxLength={100}
                  autoComplete="off"
                />
              )}
              <TextareaField label="Comment (optional)" name="comment" rows={2} maxLength={500} />
              <FormMessage state={fwdState} />
              <Button type="submit" disabled={fwdPending} className="justify-self-start">
                {fwdPending ? "Saving…" : FORWARD_LABEL[next]}
              </Button>
            </>
          )}
        </form>
      )}

      {backTargets.length > 0 && (
        <form action={back} className="grid gap-3 border-t pt-4">
          <input type="hidden" name="engagementId" value={engagementId} />
          <input type="hidden" name="from" value={status} />
          <h3 className="text-sm font-semibold">Move back</h3>
          <div className="grid gap-1.5">
            <Label htmlFor="move-back-to">Move back to</Label>
            <select id="move-back-to" name="to" className={selectClass} defaultValue={backTargets.at(-1)}>
              {backTargets.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </div>
          <p className="text-muted-foreground text-sm">
            Moving back before review clears the sign-offs that no longer apply.
          </p>
          <TextareaField label="Reason (optional)" name="comment" rows={2} maxLength={500} />
          <FormMessage state={backState} />
          <Button type="submit" variant="outline" disabled={backPending} className="justify-self-start">
            Move back
          </Button>
        </form>
      )}
    </div>
  );
}
