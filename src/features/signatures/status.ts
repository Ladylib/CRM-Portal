import type { SignatureStatus } from "@/generated/prisma/enums";
import type { EsignEventType } from "@/integrations/esign/types";

/** Terminal: nothing changes a request after this. */
export const FINAL_SIGNATURE_STATUSES: readonly SignatureStatus[] = ["SIGNED", "DECLINED", "EXPIRED", "VOIDED"];

export const SIGNATURE_STATUS_LABEL: Record<SignatureStatus, string> = {
  DRAFT: "Draft",
  SENT: "Waiting for signature",
  VIEWED: "Opened, not signed",
  SIGNED: "Signed",
  DECLINED: "Declined",
  EXPIRED: "Expired",
  VOIDED: "Withdrawn",
};

const RANK: Record<SignatureStatus, number> = {
  DRAFT: 0,
  SENT: 1,
  VIEWED: 2,
  SIGNED: 3,
  DECLINED: 3,
  EXPIRED: 3,
  VOIDED: 3,
};

/**
 * The status a request moves to on a provider event, or null to ignore the event. Statuses only
 * move forward, so late or out-of-order webhooks (a "viewed" after "signed") can't undo anything.
 */
export function nextSignatureStatus(current: SignatureStatus, event: EsignEventType): SignatureStatus | null {
  if (FINAL_SIGNATURE_STATUSES.includes(current)) return null;
  const to: SignatureStatus = event;
  return RANK[to] > RANK[current] ? to : null;
}
