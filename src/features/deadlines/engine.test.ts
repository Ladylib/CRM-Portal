import { describe, expect, it } from "vitest";
import { addMonths, parseIsoDate, todayIn, toIsoDate } from "@/lib/dates";
import { gb } from "../../../prisma/seed/jurisdictions/gb";
import {
  adjustToBusinessDay,
  computeDueDate,
  defaultEngagementName,
  defaultPeriod,
  extendedDueDate,
  generateDeadlines,
  validatePeriod,
  type DeadlineRuleData,
} from "./engine";

const d = (s: string) => parseIsoDate(s)!;
const iso = (x: Date | null) => (x ? toIsoDate(x) : null);

function rule(r: Partial<DeadlineRuleData> & Pick<DeadlineRuleData, "anchor">): DeadlineRuleData {
  return {
    name: "Rule",
    kind: "FILING",
    offsetMonths: 0,
    offsetDays: 0,
    fixedMonth: null,
    fixedDay: null,
    yearOffset: 0,
    businessDayAdjust: "NONE",
    extendable: false,
    extensionOffsetMonths: null,
    extensionOffsetDays: null,
    validFromYear: null,
    validToYear: null,
    ...r,
  };
}

/** The real GB data file, shaped like DB rows. */
function gbRules(code: string): DeadlineRuleData[] {
  const form = gb.formTypes.find((f) => f.code === code)!;
  return form.deadlines.map((x) =>
    rule({
      ...x,
      fixedMonth: x.fixedMonth ?? null,
      fixedDay: x.fixedDay ?? null,
      extensionOffsetMonths: x.extensionOffsetMonths ?? null,
      extensionOffsetDays: x.extensionOffsetDays ?? null,
      validFromYear: x.validFromYear ?? null,
      validToYear: x.validToYear ?? null,
    }),
  );
}
const ukHolidays = new Set(gb.holidays.map((h) => h.date));

describe("addMonths", () => {
  it.each([
    ["2026-01-31", 1, "2026-02-28"], // clamps
    ["2024-01-31", 1, "2024-02-29"], // leap year
    ["2026-06-30", 9, "2027-03-31"], // month-end stays month-end
    ["2026-03-31", 9, "2026-12-31"],
    ["2024-02-29", 12, "2025-02-28"],
    ["2025-02-28", -12, "2024-02-29"], // month-end backwards into a leap year
    ["2026-04-05", -12, "2025-04-05"],
    ["2026-01-15", -1, "2025-12-15"], // crosses a year backwards
    ["2026-11-15", 3, "2027-02-15"],
  ])("%s + %i months = %s", (from, n, expected) => {
    expect(iso(addMonths(d(from), n))).toBe(expected);
  });
});

describe("computeDueDate — UK data", () => {
  it("SA100 2025/26: return and balancing payment 31 Jan 2027, payments on account 31 Jan / 31 Jul 2026", () => {
    const got = generateDeadlines(gbRules("SA100"), { periodEnd: d("2026-04-05"), taxYear: 2026 });
    expect(got.map((g) => [g.name, iso(g.dueDate)])).toEqual([
      ["First payment on account", "2026-01-31"],
      ["Second payment on account", "2026-07-31"],
      ["Balancing payment due", "2027-01-31"],
      ["Online return due", "2027-01-31"],
    ]);
  });

  it.each([
    // period end, CT payment (9m + 1d), CT600 filing (12m)
    ["2026-03-31", "2027-01-01", "2027-03-31"],
    ["2026-06-30", "2027-04-01", "2027-06-30"], // 30 Jun is month end → 31 Mar + 1 day
    ["2026-12-31", "2027-10-01", "2027-12-31"],
    ["2026-05-15", "2027-02-16", "2027-05-15"], // mid-month
    ["2026-02-28", "2026-12-01", "2027-02-28"], // Feb month end → 30 Nov + 1
    ["2024-02-29", "2024-12-01", "2025-02-28"], // leap-day year end
  ])("CT600 for period ending %s: payment %s, return %s", (end, payment, filing) => {
    const got = generateDeadlines(gbRules("CT600"), { periodEnd: d(end), taxYear: Number(end.slice(0, 4)) });
    expect(Object.fromEntries(got.map((g) => [g.kind, iso(g.dueDate)]))).toEqual({ PAYMENT: payment, FILING: filing });
  });

  it("UK HMRC dates don't move for weekends (31 Jan 2027 is a Sunday)", () => {
    const due = computeDueDate(gbRules("SA800")[0]!, d("2026-04-05"), ukHolidays);
    expect(iso(due)).toBe("2027-01-31");
    expect(due.getUTCDay()).toBe(0);
  });
});

describe("business-day adjustment", () => {
  it.each([
    ["2027-01-31", "NEXT", "2027-02-01"], // Sunday → Monday
    ["2027-01-31", "PREVIOUS", "2027-01-29"], // Sunday → Friday
    ["2026-12-25", "NEXT", "2026-12-29"], // Christmas Fri → (Sat, Sun, substitute Boxing Day Mon) → Tue
    ["2026-12-25", "PREVIOUS", "2026-12-24"],
    ["2027-03-26", "NEXT", "2027-03-30"], // Good Friday + weekend + Easter Monday
    ["2027-01-01", "PREVIOUS", "2026-12-31"], // across a year boundary
    ["2026-06-10", "NEXT", "2026-06-10"], // already a working day
    ["2027-01-31", "NONE", "2027-01-31"],
  ] as const)("%s adjusted %s = %s", (date, mode, expected) => {
    expect(iso(adjustToBusinessDay(d(date), mode, ukHolidays))).toBe(expected);
  });

  it("applies the rule's adjustment after the offset", () => {
    const r = rule({ anchor: "PERIOD_END", offsetMonths: 9, businessDayAdjust: "NEXT" });
    // 2026-03-31 + 9m = 2026-12-31 (Thu, working day)
    expect(iso(computeDueDate(r, d("2026-03-31"), ukHolidays))).toBe("2026-12-31");
    // 2026-03-25 + 9m = 2026-12-25 (holiday) → 29 Dec
    expect(iso(computeDueDate(r, d("2026-03-25"), ukHolidays))).toBe("2026-12-29");
  });
});

describe("rule options", () => {
  it("FIXED_DATE clamps 29 Feb in a common year and honours offsets", () => {
    const r = rule({ anchor: "FIXED_DATE", fixedMonth: 2, fixedDay: 29, yearOffset: 1 });
    expect(iso(computeDueDate(r, d("2026-04-05")))).toBe("2027-02-28");
    expect(iso(computeDueDate(r, d("2027-04-05")))).toBe("2028-02-29");
    const shifted = rule({ anchor: "FIXED_DATE", fixedMonth: 10, fixedDay: 31, yearOffset: 0, offsetDays: 1 });
    expect(iso(computeDueDate(shifted, d("2026-04-05")))).toBe("2026-11-01");
  });

  it("rejects a FIXED_DATE rule without a date (bad data fails loudly)", () => {
    expect(() => computeDueDate(rule({ anchor: "FIXED_DATE" }), d("2026-04-05"))).toThrow(/no fixed month/);
  });

  it("filters rules by validity window", () => {
    const rules = [
      rule({ name: "Old", anchor: "PERIOD_END", validToYear: 2025 }),
      rule({ name: "New", anchor: "PERIOD_END", validFromYear: 2026 }),
      rule({ name: "Always", anchor: "PERIOD_END" }),
    ];
    const names = (y: number) =>
      generateDeadlines(rules, { periodEnd: d(`${y}-03-31`), taxYear: y }).map((g) => g.name);
    expect(names(2025)).toEqual(["Always", "Old"]);
    expect(names(2026)).toEqual(["Always", "New"]);
  });

  it("computes extensions only for extendable rules", () => {
    const ext = rule({ anchor: "PERIOD_END", extendable: true, extensionOffsetMonths: 6, businessDayAdjust: "NEXT" });
    // 2027-01-31 + 6m = 2027-07-31 (Saturday) → Mon 2 Aug
    expect(iso(extendedDueDate(ext, d("2027-01-31"), ukHolidays))).toBe("2027-08-02");
    expect(extendedDueDate(rule({ anchor: "PERIOD_END" }), d("2027-01-31"))).toBeNull();
    expect(extendedDueDate(rule({ anchor: "PERIOD_END", extendable: true }), d("2027-01-31"))).toBeNull();
  });
});

describe("engagement periods", () => {
  const taxYearEnd = { month: 4, day: 5 };

  it("tax-year forms use the jurisdiction's tax year", () => {
    const p = defaultPeriod({ basis: "TAX_YEAR", taxYear: 2026, taxYearEnd, fiscalYearEnd: { month: 12, day: 31 } })!;
    expect([iso(p.periodStart), iso(p.periodEnd)]).toEqual(["2025-04-06", "2026-04-05"]);
    expect(defaultEngagementName("SA100", p.periodStart, p.periodEnd)).toBe("SA100 2025/26");
  });

  it.each([
    [{ month: 3, day: 31 }, 2026, "2025-04-01", "2026-03-31", "CT600 2025/26"],
    [{ month: 12, day: 31 }, 2026, "2026-01-01", "2026-12-31", "CT600 2026"],
    [{ month: 6, day: 30 }, 2026, "2025-07-01", "2026-06-30", "CT600 2025/26"],
    [{ month: 2, day: 29 }, 2025, "2024-03-01", "2025-02-28", "CT600 2024/25"], // leap-day FYE in a common year
    [{ month: 2, day: 29 }, 2024, "2023-03-01", "2024-02-29", "CT600 2023/24"],
  ])("accounting-period forms use the client's year end %o (%i)", (fye, year, start, end, name) => {
    const p = defaultPeriod({ basis: "ACCOUNTING_PERIOD", taxYear: year, taxYearEnd, fiscalYearEnd: fye })!;
    expect([iso(p.periodStart), iso(p.periodEnd)]).toEqual([start, end]);
    expect(defaultEngagementName("CT600", p.periodStart, p.periodEnd)).toBe(name);
  });

  it("returns null for accounting-period forms when the client has no year end", () => {
    expect(defaultPeriod({ basis: "ACCOUNTING_PERIOD", taxYear: 2026, taxYearEnd, fiscalYearEnd: null })).toBeNull();
  });

  it("validates user-entered periods", () => {
    expect(validatePeriod(d("2026-01-01"), d("2025-12-31"))).toMatch(/after/);
    expect(validatePeriod(d("2025-01-01"), d("2026-06-30"))).toBeNull(); // 18 months exactly
    expect(validatePeriod(d("2025-01-01"), d("2026-07-01"))).toMatch(/18 months/);
    expect(validatePeriod(d("2026-01-01"), d("2026-01-01"))).toBeNull();
  });
});

describe("todayIn", () => {
  it("uses the firm's timezone, not UTC", () => {
    // 23:30 UTC on 30 Jun is already 1 Jul in London (BST, UTC+1)
    expect(iso(todayIn("Europe/London", new Date("2026-06-30T23:30:00Z")))).toBe("2026-07-01");
    // …but still 30 Jun in UTC and in New York
    expect(iso(todayIn("UTC", new Date("2026-06-30T23:30:00Z")))).toBe("2026-06-30");
    expect(iso(todayIn("America/New_York", new Date("2026-07-01T03:00:00Z")))).toBe("2026-06-30");
  });
});
