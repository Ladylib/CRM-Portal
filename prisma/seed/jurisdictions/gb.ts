import type { JurisdictionSeed } from "./types";

/**
 * United Kingdom (HMRC). Example data for the MVP; verify against current HMRC guidance before
 * relying on it. HMRC deadlines do not move for weekends/bank holidays, hence NONE.
 *
 * Anchors:
 *  - PERIOD_END: period end + offsets (e.g. CT600 filing = 12 months after accounting period end)
 *  - FIXED_DATE: fixed day/month in (period-end year + yearOffset) (e.g. SA100 = 31 Jan following)
 */
export const gb: JurisdictionSeed = {
  code: "GB",
  name: "United Kingdom (HMRC)",
  currency: "GBP",
  timezone: "Europe/London",
  taxIdLabel: "UTR",
  taxIdPattern: "^\\d{10}$",
  personalTaxYearEnd: { month: 4, day: 5 },
  formTypes: [
    {
      code: "SA100",
      name: "Self Assessment tax return (individual)",
      entityTypes: ["INDIVIDUAL"],
      deadlines: [
        { name: "Online return due", kind: "FILING", anchor: "FIXED_DATE", fixedMonth: 1, fixedDay: 31, yearOffset: 1 },
        {
          name: "Balancing payment due",
          kind: "PAYMENT",
          anchor: "FIXED_DATE",
          fixedMonth: 1,
          fixedDay: 31,
          yearOffset: 1,
        },
        // Payments on account for the tax year fall in the calendar year the tax year ends.
        {
          name: "First payment on account",
          kind: "PAYMENT",
          anchor: "FIXED_DATE",
          fixedMonth: 1,
          fixedDay: 31,
          yearOffset: 0,
        },
        {
          name: "Second payment on account",
          kind: "PAYMENT",
          anchor: "FIXED_DATE",
          fixedMonth: 7,
          fixedDay: 31,
          yearOffset: 0,
        },
      ],
    },
    {
      code: "SA800",
      name: "Partnership tax return",
      entityTypes: ["PARTNERSHIP"],
      deadlines: [
        { name: "Online return due", kind: "FILING", anchor: "FIXED_DATE", fixedMonth: 1, fixedDay: 31, yearOffset: 1 },
      ],
    },
    {
      code: "SA900",
      name: "Trust and Estate tax return",
      entityTypes: ["TRUST"],
      deadlines: [
        { name: "Online return due", kind: "FILING", anchor: "FIXED_DATE", fixedMonth: 1, fixedDay: 31, yearOffset: 1 },
        {
          name: "Balancing payment due",
          kind: "PAYMENT",
          anchor: "FIXED_DATE",
          fixedMonth: 1,
          fixedDay: 31,
          yearOffset: 1,
        },
      ],
    },
    {
      code: "CT600",
      name: "Company Tax Return",
      entityTypes: ["COMPANY"],
      periodBasis: "ACCOUNTING_PERIOD",
      deadlines: [
        { name: "Corporation Tax payment due", kind: "PAYMENT", anchor: "PERIOD_END", offsetMonths: 9, offsetDays: 1 },
        { name: "CT600 return due", kind: "FILING", anchor: "PERIOD_END", offsetMonths: 12 },
      ],
    },
  ],
  // England & Wales bank holidays (used by rules with businessDayAdjust != NONE)
  holidays: [
    { date: "2026-01-01", name: "New Year's Day" },
    { date: "2026-04-03", name: "Good Friday" },
    { date: "2026-04-06", name: "Easter Monday" },
    { date: "2026-05-04", name: "Early May bank holiday" },
    { date: "2026-05-25", name: "Spring bank holiday" },
    { date: "2026-08-31", name: "Summer bank holiday" },
    { date: "2026-12-25", name: "Christmas Day" },
    { date: "2026-12-28", name: "Boxing Day (substitute day)" },
    { date: "2027-01-01", name: "New Year's Day" },
    { date: "2027-03-26", name: "Good Friday" },
    { date: "2027-03-29", name: "Easter Monday" },
    { date: "2027-05-03", name: "Early May bank holiday" },
    { date: "2027-05-31", name: "Spring bank holiday" },
    { date: "2027-08-30", name: "Summer bank holiday" },
    { date: "2027-12-27", name: "Christmas Day (substitute day)" },
    { date: "2027-12-28", name: "Boxing Day (substitute day)" },
  ],
};
