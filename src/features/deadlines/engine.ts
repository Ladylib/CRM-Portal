/**
 * Deadline engine: turns jurisdiction DATA (DeadlineRule rows) into due dates. It never branches
 * on a jurisdiction or form code — every difference between jurisdictions lives in the rules.
 * Pure (no DB, no server imports): shared by services, the seed and the job form preview.
 */
import type { BusinessDayAdjust, DeadlineAnchor, DeadlineKind, PeriodBasis } from "@/generated/prisma/enums";
import { addDays, addMonths, clampedDate, isWeekend, toIsoDate } from "@/lib/dates";

export type DeadlineRuleData = {
  id?: string;
  name: string;
  kind: DeadlineKind;
  anchor: DeadlineAnchor;
  offsetMonths: number;
  offsetDays: number;
  fixedMonth: number | null;
  fixedDay: number | null;
  yearOffset: number;
  businessDayAdjust: BusinessDayAdjust;
  extendable: boolean;
  extensionOffsetMonths: number | null;
  extensionOffsetDays: number | null;
  validFromYear: number | null;
  validToYear: number | null;
};

/** ISO dates (yyyy-mm-dd) of non-working days other than weekends. */
export type HolidaySet = ReadonlySet<string>;

export type GeneratedDeadline = { ruleId?: string; name: string; kind: DeadlineKind; dueDate: Date };

export function isBusinessDay(d: Date, holidays: HolidaySet): boolean {
  return !isWeekend(d) && !holidays.has(toIsoDate(d));
}

/** Moves a date off weekends/holidays in the given direction (NONE leaves it alone). */
export function adjustToBusinessDay(d: Date, mode: BusinessDayAdjust, holidays: HolidaySet): Date {
  if (mode === "NONE") return d;
  const step = mode === "NEXT" ? 1 : -1;
  let out = d;
  // Bounded: no calendar has more than a few consecutive non-working days.
  for (let i = 0; i < 31 && !isBusinessDay(out, holidays); i++) out = addDays(out, step);
  return out;
}

/** Unadjusted due date for a rule, before business-day adjustment. */
function rawDueDate(rule: DeadlineRuleData, periodEnd: Date): Date {
  if (rule.anchor === "PERIOD_END") {
    return addDays(addMonths(periodEnd, rule.offsetMonths), rule.offsetDays);
  }
  if (rule.fixedMonth == null || rule.fixedDay == null) {
    throw new Error(`Deadline rule "${rule.name}" is FIXED_DATE but has no fixed month/day`);
  }
  const base = clampedDate(periodEnd.getUTCFullYear() + rule.yearOffset, rule.fixedMonth, rule.fixedDay);
  return addDays(addMonths(base, rule.offsetMonths), rule.offsetDays);
}

export function computeDueDate(rule: DeadlineRuleData, periodEnd: Date, holidays: HolidaySet = new Set()): Date {
  return adjustToBusinessDay(rawDueDate(rule, periodEnd), rule.businessDayAdjust, holidays);
}

/** Whether a rule applies to a given tax year (inclusive validity window). */
export function ruleAppliesTo(rule: Pick<DeadlineRuleData, "validFromYear" | "validToYear">, taxYear: number): boolean {
  return (
    (rule.validFromYear == null || taxYear >= rule.validFromYear) &&
    (rule.validToYear == null || taxYear <= rule.validToYear)
  );
}

/** All deadlines for an engagement period, earliest first. */
export function generateDeadlines(
  rules: readonly DeadlineRuleData[],
  period: { periodEnd: Date; taxYear: number },
  holidays: HolidaySet = new Set(),
): GeneratedDeadline[] {
  return rules
    .filter((r) => ruleAppliesTo(r, period.taxYear))
    .map((r) => ({ ruleId: r.id, name: r.name, kind: r.kind, dueDate: computeDueDate(r, period.periodEnd, holidays) }))
    .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime() || a.name.localeCompare(b.name));
}

/** The date an extension under this rule would move the deadline to, or null if the rule has none. */
export function extendedDueDate(
  rule: DeadlineRuleData,
  originalDueDate: Date,
  holidays: HolidaySet = new Set(),
): Date | null {
  if (!rule.extendable || (rule.extensionOffsetMonths == null && rule.extensionOffsetDays == null)) return null;
  const raw = addDays(addMonths(originalDueDate, rule.extensionOffsetMonths ?? 0), rule.extensionOffsetDays ?? 0);
  return adjustToBusinessDay(raw, rule.businessDayAdjust, holidays);
}

// ───────────────────────── Engagement periods ─────────────────────────

export type PeriodInput = {
  basis: PeriodBasis;
  taxYear: number;
  /** Jurisdiction's personal tax year end, e.g. UK 5 April. */
  taxYearEnd: { month: number; day: number };
  /** Client's fiscal year end, if recorded. */
  fiscalYearEnd?: { month: number; day: number } | null;
};

/**
 * Default 12-month period for an engagement ending in `taxYear`. Returns null when the form is
 * based on the accounting period but the client has no fiscal year end recorded (the user must
 * then enter the period).
 */
export function defaultPeriod(input: PeriodInput): { periodStart: Date; periodEnd: Date } | null {
  const end = input.basis === "ACCOUNTING_PERIOD" ? input.fiscalYearEnd : input.taxYearEnd;
  if (!end) return null;
  const periodEnd = clampedDate(input.taxYear, end.month, end.day);
  return { periodStart: addDays(addMonths(periodEnd, -12), 1), periodEnd };
}

/** "2025/26" for a period spanning two calendar years, otherwise "2026". */
export function periodLabel(periodStart: Date, periodEnd: Date): string {
  const s = periodStart.getUTCFullYear();
  const e = periodEnd.getUTCFullYear();
  return s === e ? String(e) : `${s}/${String(e).slice(-2)}`;
}

export function defaultEngagementName(formCode: string, periodStart: Date, periodEnd: Date): string {
  return `${formCode} ${periodLabel(periodStart, periodEnd)}`;
}

/** Sanity limits for a user-entered period. */
export function validatePeriod(periodStart: Date, periodEnd: Date): string | null {
  if (periodEnd < periodStart) return "The period must end after it starts.";
  if (periodEnd > addMonths(addDays(periodStart, -1), 18)) return "A period can be at most 18 months long.";
  return null;
}
