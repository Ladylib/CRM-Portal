import { z } from "zod";
import type { EngagementStatus } from "@/generated/prisma/enums";

export const PortalInviteSchema = z.object({
  name: z.string().trim().min(1, { error: "Enter their name." }).max(120),
  email: z
    .email({ error: "Enter a valid email address." })
    .trim()
    .max(254)
    .transform((v) => v.toLowerCase()),
});
export type PortalInviteInput = z.output<typeof PortalInviteSchema>;

/** What clients see of the job pipeline: plain words, and the internal review steps merged. */
export const CLIENT_STEPS = [
  { label: "Collecting documents", statuses: ["AWAITING_DOCUMENTS"] },
  { label: "Preparing your return", statuses: ["IN_PREPARATION", "IN_REVIEW"] },
  { label: "Ready to sign", statuses: ["READY_TO_SIGN"] },
  { label: "Filed", statuses: ["FILED", "CLOSED"] },
] as const satisfies readonly { label: string; statuses: readonly EngagementStatus[] }[];

export function clientStepIndex(status: EngagementStatus): number {
  return CLIENT_STEPS.findIndex((s) => (s.statuses as readonly EngagementStatus[]).includes(status));
}

export const CLIENT_STATUS_TEXT: Record<EngagementStatus, string> = {
  AWAITING_DOCUMENTS: "We're waiting for your documents.",
  IN_PREPARATION: "We're preparing your return.",
  IN_REVIEW: "Your return is being checked by a second member of our team.",
  READY_TO_SIGN: "Your return is ready. Please review and sign it.",
  FILED: "Your return has been filed.",
  CLOSED: "This job is complete.",
};
