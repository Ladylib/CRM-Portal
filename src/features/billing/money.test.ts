import { describe, expect, it } from "vitest";
import {
  centsToInput,
  decimalToHundredths,
  formatInvoiceNumber,
  formatMoney,
  hundredthsToString,
  invoiceDisplayStatus,
  invoiceTotals,
  lineAmountCents,
  outstandingCents,
  parseMoney,
  parseQuantity,
  taxCents,
} from "./money";

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("line and invoice totals", () => {
  it("multiplies hundredths by unit price with half-up rounding", () => {
    expect(lineAmountCents(100, 50000)).toBe(50000);
    expect(lineAmountCents(150, 12000)).toBe(18000);
    expect(lineAmountCents(33, 1001)).toBe(330); // 330.33
    expect(lineAmountCents(50, 1)).toBe(1); // 0.5 rounds up
    expect(lineAmountCents(100, -2500)).toBe(-2500); // discount line
    expect(lineAmountCents(50, -1)).toBe(-1); // away from zero
  });

  it("rounds tax once on the subtotal", () => {
    expect(taxCents(10000, 2000)).toBe(2000);
    expect(taxCents(333, 2000)).toBe(67); // 66.6
    expect(taxCents(1, 0)).toBe(0);
  });

  it("sums lines and adds tax", () => {
    const t = invoiceTotals(
      [
        { quantityHundredths: 100, unitPriceCents: 75000 },
        { quantityHundredths: 250, unitPriceCents: 15000 },
        { quantityHundredths: 100, unitPriceCents: -5000 },
      ],
      2000,
    );
    expect(t.amounts).toEqual([75000, 37500, -5000]);
    expect(t).toMatchObject({ subtotalCents: 107500, taxCents: 21500, totalCents: 129000 });
    expect(invoiceTotals([], 2000)).toMatchObject({ subtotalCents: 0, taxCents: 0, totalCents: 0 });
  });

  it("stays exact at the limits", () => {
    expect(lineAmountCents(1_000_000, 100_000_000)).toBe(1_000_000_000_000);
  });
});

describe("parsing and formatting", () => {
  it("parses money", () => {
    expect(parseMoney("1,234.5")).toBe(123450);
    expect(parseMoney("£750")).toBe(75000);
    expect(parseMoney(" 0.07 ")).toBe(7);
    expect(parseMoney("-20")).toBe(-2000);
    for (const bad of ["", "abc", "1.234", "1e5", "--1", "."]) expect(parseMoney(bad)).toBeNull();
  });

  it("parses quantities", () => {
    expect(parseQuantity("1.5")).toBe(150);
    expect(parseQuantity("2")).toBe(200);
    expect(parseQuantity("0.25")).toBe(25);
    expect(parseQuantity("-1")).toBeNull();
    expect(parseQuantity("1.555")).toBeNull();
  });

  it("round-trips Decimal strings", () => {
    expect(decimalToHundredths("1.5")).toBe(150);
    expect(decimalToHundredths({ toString: () => "12.25" })).toBe(1225);
    expect(hundredthsToString(150)).toBe("1.5");
    expect(hundredthsToString(200)).toBe("2");
    expect(hundredthsToString(1225)).toBe("12.25");
    expect(hundredthsToString(5)).toBe("0.05");
    expect(centsToInput(123450)).toBe("1234.50");
    expect(centsToInput(-7)).toBe("-0.07");
  });

  it("formats money and invoice numbers", () => {
    expect(formatMoney(123450, "GBP")).toBe("£1,234.50");
    expect(formatInvoiceNumber(2026, 1)).toBe("INV-2026-0001");
    expect(formatInvoiceNumber(2026, 12345)).toBe("INV-2026-12345");
  });
});

describe("status", () => {
  const today = d("2026-12-05");
  it("computes overdue for sent invoices past due", () => {
    expect(invoiceDisplayStatus({ status: "SENT", dueDate: d("2026-12-04") }, today)).toBe("OVERDUE");
    expect(invoiceDisplayStatus({ status: "SENT", dueDate: d("2026-12-05") }, today)).toBe("SENT");
    expect(invoiceDisplayStatus({ status: "PAID", dueDate: d("2026-01-01") }, today)).toBe("PAID");
    expect(invoiceDisplayStatus({ status: "DRAFT", dueDate: null }, today)).toBe("DRAFT");
  });

  it("never reports negative outstanding", () => {
    expect(outstandingCents({ totalCents: 1000, amountPaidCents: 400 })).toBe(600);
    expect(outstandingCents({ totalCents: 1000, amountPaidCents: 1200 })).toBe(0);
  });
});
