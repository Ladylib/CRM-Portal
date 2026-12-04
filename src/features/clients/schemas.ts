import { z } from "zod";

export const CLIENT_TYPES = ["INDIVIDUAL", "COMPANY", "PARTNERSHIP", "TRUST"] as const;
export const CLIENT_STATUSES = ["PROSPECT", "ACTIVE", "INACTIVE", "ARCHIVED"] as const;

export const CLIENT_TYPE_LABEL: Record<(typeof CLIENT_TYPES)[number], string> = {
  INDIVIDUAL: "Individual",
  COMPANY: "Company",
  PARTNERSHIP: "Partnership",
  TRUST: "Trust",
};

export const CLIENT_STATUS_LABEL: Record<(typeof CLIENT_STATUSES)[number], string> = {
  PROSPECT: "Prospect",
  ACTIVE: "Active",
  INACTIVE: "Inactive",
  ARCHIVED: "Archived",
};

/** Optional text from a form: trims, empty → undefined. */
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { error: `Use at most ${max} characters.` })
    .optional()
    .transform((v) => (v ? v : undefined));

const optionalInt = (min: number, max: number) =>
  z
    .union([z.literal(""), z.coerce.number().int().min(min).max(max)])
    .optional()
    .transform((v) => (v === "" || v === undefined ? undefined : v));

const optionalCuid = z
  .union([z.literal(""), z.cuid()])
  .optional()
  .transform((v) => (v ? v : undefined));

export const ContactSchema = z.object({
  email: z
    .union([z.literal(""), z.email({ error: "Enter a valid email address." }).max(254)])
    .optional()
    .transform((v) => (v ? v.toLowerCase() : undefined)),
  phone: text(40),
  addressLine1: text(200),
  addressLine2: text(200),
  city: text(100),
  region: text(100),
  postalCode: text(20),
  country: text(2),
});

// Leap year so 29 Feb is a valid fiscal year end.
const daysInMonth = (m: number) => new Date(Date.UTC(2024, m, 0)).getUTCDate();

export const ClientInputSchema = ContactSchema.extend({
  type: z.enum(CLIENT_TYPES, { error: "Choose a client type." }),
  status: z.enum(CLIENT_STATUSES).default("ACTIVE"),
  displayName: text(200),
  firstName: text(100),
  lastName: text(100),
  dateOfBirth: z
    .union([z.literal(""), z.iso.date({ error: "Enter a valid date." })])
    .optional()
    .transform((v) => (v ? v : undefined)),
  legalName: text(200),
  registrationNumber: text(50),
  /** Blank on update = keep the existing value (the stored value is never sent to the browser). */
  taxId: text(30),
  jurisdictionId: z.cuid({ error: "Choose a jurisdiction." }),
  fiscalYearEndMonth: optionalInt(1, 12),
  fiscalYearEndDay: optionalInt(1, 31),
  managerId: optionalCuid,
}).superRefine((v, ctx) => {
  if (v.type === "INDIVIDUAL") {
    if (!v.firstName) ctx.addIssue({ code: "custom", path: ["firstName"], message: "Enter a first name." });
    if (!v.lastName) ctx.addIssue({ code: "custom", path: ["lastName"], message: "Enter a last name." });
  } else if (!v.legalName) {
    ctx.addIssue({ code: "custom", path: ["legalName"], message: "Enter the legal name." });
  }
  const m = v.fiscalYearEndMonth;
  const d = v.fiscalYearEndDay;
  if ((m === undefined) !== (d === undefined)) {
    ctx.addIssue({ code: "custom", path: ["fiscalYearEndDay"], message: "Enter both day and month, or neither." });
  } else if (m !== undefined && d !== undefined && d > daysInMonth(m)) {
    ctx.addIssue({ code: "custom", path: ["fiscalYearEndDay"], message: "That day doesn't exist in that month." });
  }
  if (v.type === "COMPANY" && m === undefined) {
    ctx.addIssue({ code: "custom", path: ["fiscalYearEndMonth"], message: "Companies need a fiscal year end." });
  }
  if (v.dateOfBirth && v.type !== "INDIVIDUAL") {
    ctx.addIssue({ code: "custom", path: ["dateOfBirth"], message: "Only individuals have a date of birth." });
  }
});
export type ClientInput = z.output<typeof ClientInputSchema>;
export type ContactInput = z.output<typeof ContactSchema>;

export const ClientListQuerySchema = z.object({
  q: text(100),
  type: z.enum(CLIENT_TYPES).optional().catch(undefined),
  status: z.enum(CLIENT_STATUSES).optional().catch(undefined),
  tagId: z.cuid().optional().catch(undefined),
  managerId: z.cuid().optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10_000).catch(1).default(1),
});
export type ClientListQuery = z.output<typeof ClientListQuerySchema>;

export const TaxIdLookupSchema = z.object({ taxId: z.string().trim().min(4).max(30) });

export const IdSchema = z.cuid();
