import { z } from "zod";
import { isoDate } from "@/features/engagements/schemas";

export const DEADLINE_KINDS = ["FILING", "PAYMENT", "OTHER"] as const;
export const DEADLINE_KIND_LABEL: Record<(typeof DEADLINE_KINDS)[number], string> = {
  FILING: "Filing",
  PAYMENT: "Payment",
  OTHER: "Other",
};

export const DEADLINE_STATUS_LABEL = { OPEN: "Open", COMPLETED: "Completed", WAIVED: "Waived" } as const;

export const EXTENSION_STATUSES = ["PLANNED", "REQUESTED", "GRANTED", "REJECTED"] as const;
export const EXTENSION_STATUS_LABEL: Record<(typeof EXTENSION_STATUSES)[number], string> = {
  PLANNED: "Planned",
  REQUESTED: "Requested",
  GRANTED: "Granted",
  REJECTED: "Rejected",
};

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { error: `Use at most ${max} characters.` })
    .optional()
    .transform((v) => (v ? v : undefined));

export const AddDeadlineSchema = z.object({
  engagementId: z.cuid(),
  name: z.string().trim().min(1, { error: "Enter a name." }).max(120),
  kind: z.enum(DEADLINE_KINDS, { error: "Choose a type." }),
  dueDate: isoDate(),
});
export type AddDeadlineInput = z.output<typeof AddDeadlineSchema>;

export const SetDeadlineStatusSchema = z.object({
  deadlineId: z.cuid(),
  status: z.enum(["OPEN", "COMPLETED", "WAIVED"]),
});

export const ExtensionSchema = z
  .object({
    status: z.enum(EXTENSION_STATUSES, { error: "Choose a status." }),
    newDueDate: z
      .union([z.literal(""), isoDate()])
      .optional()
      .transform((v) => (v ? v : undefined)),
    reference: text(100),
    notes: text(1000),
  })
  .superRefine((v, ctx) => {
    if (v.status === "GRANTED" && !v.newDueDate) {
      ctx.addIssue({ code: "custom", path: ["newDueDate"], message: "Enter the new due date that was granted." });
    }
  });
export type ExtensionInput = z.output<typeof ExtensionSchema>;

export const DEADLINE_RANGES = ["overdue", "30", "90", "open"] as const;
export const DEADLINE_RANGE_LABEL: Record<(typeof DEADLINE_RANGES)[number], string> = {
  overdue: "Overdue",
  "30": "Next 30 days",
  "90": "Next 90 days",
  open: "All open",
};

export const DeadlineQuerySchema = z.object({
  view: z.enum(["list", "month"]).catch("list").default("list"),
  range: z.enum(DEADLINE_RANGES).catch("90").default("90"),
  /** yyyy-mm for the month view. */
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional()
    .catch(undefined),
  assigneeId: z.cuid().optional().catch(undefined),
  kind: z.enum(DEADLINE_KINDS).optional().catch(undefined),
});
export type DeadlineQuery = z.output<typeof DeadlineQuerySchema>;
