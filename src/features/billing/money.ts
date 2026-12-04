/**
 * Pure money helpers. Amounts are integer minor units (cents/pence); quantities are integer
 * hundredths (1.5 hours = 150), matching `InvoiceLineItem.quantity Decimal(10,2)`. Rounding is
 * half away from zero, per line and once for tax on the subtotal. No floating point is used
 * for arithmetic.
 */

export const MAX_QUANTITY_HUNDREDTHS = 1_000_000; // 10,000.00 units/hours
export const MAX_UNIT_PRICE_CENTS = 100_000_000; // 1,000,000.00
export const MAX_LINES = 50;

const ZERO = BigInt(0);
const TWO = BigInt(2);

/** Rounds n / d to the nearest integer, halves away from zero (d > 0). */
function divRound(n: bigint, d: bigint): bigint {
  const neg = n < ZERO;
  const abs = neg ? -n : n;
  const q = (abs * TWO + d) / (TWO * d);
  return neg ? -q : q;
}

export function lineAmountCents(quantityHundredths: number, unitPriceCents: number): number {
  return Number(divRound(BigInt(quantityHundredths) * BigInt(unitPriceCents), BigInt(100)));
}

export function taxCents(subtotalCents: number, taxRateBps: number): number {
  return Number(divRound(BigInt(subtotalCents) * BigInt(taxRateBps), BigInt(10_000)));
}

export type LineInput = { quantityHundredths: number; unitPriceCents: number };

export function invoiceTotals(lines: LineInput[], taxRateBps: number) {
  const amounts = lines.map((l) => lineAmountCents(l.quantityHundredths, l.unitPriceCents));
  const subtotalCents = amounts.reduce((a, b) => a + b, 0);
  const tax = taxCents(subtotalCents, taxRateBps);
  return { amounts, subtotalCents, taxCents: tax, totalCents: subtotalCents + tax };
}

const DECIMAL = /^(-)?(\d{1,12})(?:\.(\d{1,2}))?$/;

/** Parses "1,234.5" / "£1234.50" / "-20" into minor units; null if it isn't a 2dp amount. */
export function parseMoney(input: string): number | null {
  const s = input.trim().replace(/[£$€,\s]/g, "");
  const m = DECIMAL.exec(s);
  if (!m) return null;
  const cents = Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0"));
  return m[1] ? -cents : cents;
}

/** Parses "1.5" into hundredths (150); null if invalid or negative. */
export function parseQuantity(input: string): number | null {
  const m = DECIMAL.exec(input.trim().replace(/,/g, ""));
  if (!m || m[1]) return null;
  return Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0"));
}

/** Prisma Decimal (or its string form) → hundredths. */
export function decimalToHundredths(value: { toString(): string } | string): number {
  const parsed = parseQuantity(typeof value === "string" ? value : value.toString());
  if (parsed === null) throw new Error("Invalid quantity");
  return parsed;
}

/** Hundredths → "1.5" / "2" (for inputs and Decimal columns). */
export function hundredthsToString(hundredths: number): string {
  const sign = hundredths < 0 ? "-" : "";
  const abs = Math.abs(hundredths);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  if (frac === 0) return `${sign}${whole}`;
  return `${sign}${whole}.${String(frac).padStart(2, "0").replace(/0$/, "")}`;
}

/** Minor units → "1234.50" for form inputs. */
export function centsToInput(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

export function formatMoney(cents: number, currency: string): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(cents / 100);
}

/** Display-only invoice number, e.g. INV-2026-0001. */
export function formatInvoiceNumber(year: number, sequence: number): string {
  return `INV-${year}-${String(sequence).padStart(4, "0")}`;
}

export const INVOICE_DISPLAY_STATUSES = ["DRAFT", "SENT", "OVERDUE", "PAID", "VOID"] as const;
export type InvoiceDisplayStatus = (typeof INVOICE_DISPLAY_STATUSES)[number];

export const INVOICE_STATUS_LABEL: Record<InvoiceDisplayStatus, string> = {
  DRAFT: "Draft",
  SENT: "Sent",
  OVERDUE: "Overdue",
  PAID: "Paid",
  VOID: "Void",
};

/** "Overdue" is computed: sent, unpaid and past its due date (firm's today). */
export function invoiceDisplayStatus(
  invoice: { status: "DRAFT" | "SENT" | "PAID" | "VOID"; dueDate: Date | null },
  today: Date,
): InvoiceDisplayStatus {
  if (invoice.status === "SENT" && invoice.dueDate && invoice.dueDate.getTime() < today.getTime()) {
    return "OVERDUE";
  }
  return invoice.status;
}

export function outstandingCents(invoice: { totalCents: number; amountPaidCents: number }): number {
  return Math.max(0, invoice.totalCents - invoice.amountPaidCents);
}
