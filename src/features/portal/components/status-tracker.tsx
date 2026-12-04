import type { EngagementStatus } from "@/generated/prisma/enums";
import { cn } from "@/lib/utils";
import { CLIENT_STATUS_TEXT, CLIENT_STEPS, clientStepIndex } from "../schemas";

/** The client-facing progress of a return: four plain-language steps. */
export function StatusTracker({ status }: { status: EngagementStatus }) {
  const current = clientStepIndex(status);
  const complete = status === "FILED" || status === "CLOSED";
  return (
    <div className="grid gap-3">
      <ol className="grid gap-2 sm:grid-cols-4" aria-label="Progress of your return">
        {CLIENT_STEPS.map((step, i) => {
          const done = i < current || (complete && i === current);
          const isCurrent = i === current && !complete;
          return (
            <li
              key={step.label}
              aria-current={isCurrent ? "step" : undefined}
              className={cn(
                "flex items-center gap-2 rounded-lg border p-2 text-sm",
                done && "bg-muted text-muted-foreground",
                isCurrent && "border-primary bg-primary text-primary-foreground font-medium",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "grid size-6 shrink-0 place-items-center rounded-full border text-xs",
                  isCurrent && "border-primary-foreground",
                )}
              >
                {done ? "✓" : i + 1}
              </span>
              <span>
                {done && <span className="sr-only">Done: </span>}
                {isCurrent && <span className="sr-only">Current step: </span>}
                {step.label}
              </span>
            </li>
          );
        })}
      </ol>
      <p>{CLIENT_STATUS_TEXT[status]}</p>
    </div>
  );
}
