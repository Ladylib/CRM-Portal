import { z } from "zod";
import { isoDate } from "@/features/engagements/schemas";
import {
  INVOICE_DISPLAY_STATUSES,
  MAX_LINES,
  MAX_QUANTITY_HUNDREDTHS,
  MAX_UNIT_PRICE_CENTS,
  parseMoney,
  parseQuantity,
} from "./money";

export const LINE_KINDS = ["FIXED", "HOURLY", "EXPENSE"] as const;
export const LINE_KIND_LABEL: Record<(typeof LINE_KINDS)[number], string> = {
  FIXED: "Fixed fee",
  HOURLY: "Hourly",
  EXPENSE: "Expense",
};

export const BILLING_TYPES = ["FIXED", "HOURLY"] as const;

/** "1,234.50" → cents. `allowNegative` for discount lines. */
const money = ({ min, max, msg }: { min: number; max: number; msg: string }) =>
  z.string({ error: msg }).transform((v, ctx) => {
    const cents = parseMoney(v);
    if (cents === null || cents < min || cents > max) {
      ctx.addIssue({ code: "custom", message: msg });
      return z.NEVER;
    }
    return cents;
  });

const optionalMoney = (msg: string) =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (!v || !v.trim()) return null;
      const cents = parseMoney(v);
      if (cents === null || cents < 0 || cents > MAX_UNIT_PRICE_CENTS) {
        ctx.addIssue({ code: "custom", message: msg });
        return z.NEVER;
      }
      return cents;
    });

export const LineSchema = z.object({
  kind: z.enum(LINE_KINDS, { error: "Choose a line type." }),
  description: z
    .string()
    .trim()
    .min(1, { error: "Enter a description." })
    .max(200, { error: "Use at most 200 characters." }),
  quantity: z.string({ error: "Enter a quantity." }).transform((v, ctx) => {
    const q = parseQuantity(v);
    if (q === null || q <= 0 || q > MAX_QUANTITY_HUNDREDTHS) {
      ctx.addIssue({ code: "custom", message: "Enter a quantity above 0 with up to 2 decimals." });
      return z.NEVER;
    }
    return q;
  }),
  unitPrice: money({
    min: -MAX_UNIT_PRICE_CENTS,
    max: MAX_UNIT_PRICE_CENTS,
    msg: "Enter an amount like 250.00 (negative for a discount).",
  }),
});
export type LineInput = z.output<typeof LineSchema>;

export const UpdateDraftSchema = z.object({
  notes: z
    .string()
    .trim()
    .max(1000, { error: "Use at most 1000 characters." })
    .optional()
    .transform((v) => (v ? v : null)),
  lines: z.array(LineSchema).max(MAX_LINES, { error: `Use at most ${MAX_LINES} lines.` }),
});
export type UpdateDraftInput = z.output<typeof UpdateDraftSchema>;

/** Repeated form fields (kind, description, quantity, unitPrice) → line objects. Blank rows are dropped. */
export function draftFromFormData(formData: FormData) {
  const col = (name: string) => formData.getAll(name).map((v) => (typeof v === "string" ? v : ""));
  const kinds = col("kind");
  const descriptions = col("description");
  const quantities = col("quantity");
  const prices = col("unitPrice");
  const lines = descriptions
    .map((description, i) => ({
      kind: kinds[i] ?? "",
      description,
      quantity: quantities[i] ?? "",
      unitPrice: prices[i] ?? "",
    }))
    .filter((l) => l.description.trim() || l.unitPrice.trim());
  const notes = formData.get("notes");
  return { notes: typeof notes === "string" ? notes : undefined, lines };
}

export const BillingSettingsSchema = z
  .object({
    billingType: z.enum(BILLING_TYPES, { error: "Choose fixed fee or hourly." }),
    fixedFee: optionalMoney("Enter a fee like 750.00."),
    hourlyRate: optionalMoney("Enter a rate like 120.00."),
  })
  .refine((v) => v.billingType !== "FIXED" || v.fixedFee !== null, {
    error: "Enter the fixed fee.",
    path: ["fixedFee"],
  })
  .refine((v) => v.billingType !== "HOURLY" || v.hourlyRate !== null, {
    error: "Enter the hourly rate.",
    path: ["hourlyRate"],
  });
export type BillingSettingsInput = z.output<typeof BillingSettingsSchema>;

export const RecordPaymentSchema = z.object({
  amount: money({ min: 1, max: 10_000_000_000, msg: "Enter the amount received, like 120.00." }),
  paidOn: isoDate("Enter the date it was received."),
  reference: z
    .string()
    .trim()
    .max(100, { error: "Use at most 100 characters." })
    .optional()
    .transform((v) => (v ? v : undefined)),
});
export type RecordPaymentInput = z.output<typeof RecordPaymentSchema>;

const optionalDate = z
  .union([z.literal(""), isoDate()])
  .optional()
  .transform((v) => (v ? v : undefined));

export const InvoiceFilterSchema = z.object({
  status: z
    .union([z.literal(""), z.enum(INVOICE_DISPLAY_STATUSES)])
    .optional()
    .transform((v) => (v ? v : undefined)),
  q: z
    .string()
    .trim()
    .max(100)
    .optional()
    .transform((v) => (v ? v : undefined)),
});
export type InvoiceFilter = z.output<typeof InvoiceFilterSchema>;

export const ReportRangeSchema = z
  .object({ from: optionalDate, to: optionalDate })
  .refine((v) => !v.from || !v.to || v.from.getTime() <= v.to.getTime(), {
    error: "The start date must be on or before the end date.",
    path: ["to"],
  });
export type ReportRange = z.output<typeof ReportRangeSchema>;

export const CheckoutOutcomeSchema = z.object({ outcome: z.enum(["SUCCEEDED", "FAILED"]) });
