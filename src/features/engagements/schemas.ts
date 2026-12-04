import { z } from "zod";
import { parseIsoDate } from "@/lib/dates";
import { ENGAGEMENT_STATUSES } from "./workflow";

const optionalCuid = z
  .union([z.literal(""), z.cuid()])
  .optional()
  .transform((v) => (v ? v : undefined));

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { error: `Use at most ${max} characters.` })
    .optional()
    .transform((v) => (v ? v : undefined));

/** yyyy-mm-dd → UTC-midnight Date. */
export const isoDate = (msg = "Enter a valid date.") =>
  z
    .string({ error: msg })
    .trim()
    .transform((v, ctx) => {
      const d = parseIsoDate(v);
      if (!d) {
        ctx.addIssue({ code: "custom", message: msg });
        return z.NEVER;
      }
      return d;
    });

const optionalIsoDate = z
  .union([z.literal(""), isoDate()])
  .optional()
  .transform((v) => (v ? v : undefined));

export const TAX_YEAR_MIN = 2000;
export const TAX_YEAR_MAX = 2100;

export const CreateEngagementSchema = z.object({
  clientId: z.cuid(),
  formTypeId: z.cuid({ error: "Choose a form." }),
  taxYear: z.coerce
    .number({ error: "Enter a year." })
    .int()
    .min(TAX_YEAR_MIN, { error: "Enter a year from 2000." })
    .max(TAX_YEAR_MAX, { error: "Enter a year before 2100." }),
  /** Optional: defaults from the form's period basis. Required when the client has no year end. */
  periodStart: optionalIsoDate,
  periodEnd: optionalIsoDate,
  name: text(120),
  preparerId: optionalCuid,
  reviewerId: optionalCuid,
  partnerId: optionalCuid,
});
export type CreateEngagementInput = z.output<typeof CreateEngagementSchema>;

export const UpdateEngagementSchema = z.object({
  name: z.string().trim().min(1, { error: "Enter a name." }).max(120),
  periodStart: isoDate(),
  periodEnd: isoDate(),
  preparerId: optionalCuid,
  reviewerId: optionalCuid,
  partnerId: optionalCuid,
});
/** Omitted assignees mean "unassigned". */
export type UpdateEngagementInput = Omit<
  z.output<typeof UpdateEngagementSchema>,
  "preparerId" | "reviewerId" | "partnerId"
> &
  Partial<Pick<z.output<typeof UpdateEngagementSchema>, "preparerId" | "reviewerId" | "partnerId">>;

export const ChangeStatusSchema = z.object({
  engagementId: z.cuid(),
  to: z.enum(ENGAGEMENT_STATUSES, { error: "Choose a status." }),
  /** The status the user saw; rejects the move if someone else changed it meanwhile. */
  from: z.enum(ENGAGEMENT_STATUSES).optional(),
  comment: text(500),
  filingReference: text(100),
});
export type ChangeStatusInput = z.output<typeof ChangeStatusSchema>;

export const EngagementListQuerySchema = z.object({
  q: text(100),
  status: z.enum(ENGAGEMENT_STATUSES).optional().catch(undefined),
  assigneeId: z.cuid().optional().catch(undefined),
  formTypeId: z.cuid().optional().catch(undefined),
  taxYear: z.coerce.number().int().min(TAX_YEAR_MIN).max(TAX_YEAR_MAX).optional().catch(undefined),
  /** Table view hides closed jobs unless asked. */
  includeClosed: z
    .enum(["1"])
    .optional()
    .catch(undefined)
    .transform((v) => v === "1"),
  page: z.coerce.number().int().min(1).max(10_000).catch(1).default(1),
});
export type EngagementListQuery = z.output<typeof EngagementListQuerySchema>;
