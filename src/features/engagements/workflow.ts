/**
 * Engagement status pipeline and sign-off rules. Pure, so the board can show what a move will do
 * and the service enforces exactly the same rules.
 *
 *  Awaiting documents → In preparation → In review → Ready to sign → Filed → Closed
 *
 *  - Forward moves go one step at a time.
 *  - Moving into "In review" IS the preparer sign-off (by the person making the move).
 *  - Moving into "Ready to sign" IS the reviewer sign-off; the reviewer must differ from the preparer.
 *  - Moving back reopens work and clears the sign-offs it invalidates.
 *  - Once filed, a job can only be closed, or reopened from Closed back to Filed.
 */
import type { EngagementStatus } from "@/generated/prisma/enums";

export const ENGAGEMENT_STATUSES = [
  "AWAITING_DOCUMENTS",
  "IN_PREPARATION",
  "IN_REVIEW",
  "READY_TO_SIGN",
  "FILED",
  "CLOSED",
] as const satisfies readonly EngagementStatus[];

export const STATUS_LABEL: Record<EngagementStatus, string> = {
  AWAITING_DOCUMENTS: "Awaiting documents",
  IN_PREPARATION: "In preparation",
  IN_REVIEW: "In review",
  READY_TO_SIGN: "Ready to sign",
  FILED: "Filed",
  CLOSED: "Closed",
};

/** Statuses that count as "open work" (dashboard, workload). */
export const OPEN_STATUSES = ENGAGEMENT_STATUSES.slice(0, 4);

export const statusIndex = (s: EngagementStatus) => ENGAGEMENT_STATUSES.indexOf(s);

export type SignoffState = {
  status: EngagementStatus;
  preparedById: string | null;
  reviewedById: string | null;
};

export type TransitionEffect =
  | "PREPARER_SIGNOFF"
  | "REVIEWER_SIGNOFF"
  | "CLEAR_PREPARER_SIGNOFF"
  | "CLEAR_REVIEWER_SIGNOFF"
  | "MARK_FILED"
  | "MARK_CLOSED"
  | "REOPEN";

export type TransitionCheck =
  { ok: true; effects: TransitionEffect[]; requiresSignoffPermission: boolean } | { ok: false; reason: string };

export function checkTransition(e: SignoffState, to: EngagementStatus, actorId: string): TransitionCheck {
  const from = statusIndex(e.status);
  const target = statusIndex(to);
  if (from === target) return { ok: false, reason: `The job is already ${STATUS_LABEL[to].toLowerCase()}.` };

  // Backwards
  if (target < from) {
    if (e.status === "CLOSED" && to === "FILED")
      return { ok: true, effects: ["REOPEN"], requiresSignoffPermission: false };
    if (from >= statusIndex("FILED")) {
      return {
        ok: false,
        reason: "A filed return can't be moved back. Reopen it from Closed, or start a new job for an amendment.",
      };
    }
    const effects: TransitionEffect[] = [];
    if (target < statusIndex("READY_TO_SIGN") && e.reviewedById) effects.push("CLEAR_REVIEWER_SIGNOFF");
    if (target < statusIndex("IN_REVIEW") && e.preparedById) effects.push("CLEAR_PREPARER_SIGNOFF");
    return { ok: true, effects, requiresSignoffPermission: false };
  }

  // Forwards: one step at a time
  if (target !== from + 1) {
    return { ok: false, reason: `Move to ${STATUS_LABEL[ENGAGEMENT_STATUSES[from + 1]!].toLowerCase()} first.` };
  }
  switch (to) {
    case "IN_PREPARATION":
      return { ok: true, effects: [], requiresSignoffPermission: false };
    case "IN_REVIEW":
      return { ok: true, effects: ["PREPARER_SIGNOFF"], requiresSignoffPermission: true };
    case "READY_TO_SIGN":
      if (!e.preparedById) return { ok: false, reason: "The preparer hasn't signed off yet." };
      if (e.preparedById === actorId) {
        return { ok: false, reason: "You prepared this return, so someone else must review it." };
      }
      return { ok: true, effects: ["REVIEWER_SIGNOFF"], requiresSignoffPermission: true };
    case "FILED":
      if (!e.reviewedById) return { ok: false, reason: "The review hasn't been signed off yet." };
      return { ok: true, effects: ["MARK_FILED"], requiresSignoffPermission: true };
    case "CLOSED":
      return { ok: true, effects: ["MARK_CLOSED"], requiresSignoffPermission: false };
    default:
      return { ok: false, reason: "That move isn't allowed." };
  }
}

/** Short description of what a move will do, for confirmations. */
export function describeTransition(effects: readonly TransitionEffect[], to: EngagementStatus): string {
  if (effects.includes("PREPARER_SIGNOFF")) return "This signs the job off as prepared by you.";
  if (effects.includes("REVIEWER_SIGNOFF")) return "This signs the review off as approved by you.";
  if (effects.includes("MARK_FILED")) return "This records the return as filed and completes its filing deadlines.";
  if (effects.includes("CLEAR_PREPARER_SIGNOFF")) return "This reopens the work and clears the existing sign-offs.";
  if (effects.includes("CLEAR_REVIEWER_SIGNOFF")) return "This clears the reviewer's sign-off.";
  return `Move to ${STATUS_LABEL[to]}.`;
}

/** Moves that change sign-off or filing state and therefore deserve a confirmation step. */
export function needsConfirmation(effects: readonly TransitionEffect[]): boolean {
  return effects.some((e) => e !== "MARK_CLOSED");
}
