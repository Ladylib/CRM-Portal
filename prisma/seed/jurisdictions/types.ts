import type {
  BusinessDayAdjust,
  ClientType,
  DeadlineAnchor,
  DeadlineKind,
  PeriodBasis,
} from "../../../src/generated/prisma/enums";

/**
 * Shape of a jurisdiction data file. Adding a jurisdiction = adding one of these files and
 * registering it in ./index.ts. No application code changes.
 */
export type JurisdictionSeed = {
  code: string;
  name: string;
  currency: string;
  timezone: string;
  taxIdLabel: string;
  taxIdPattern?: string;
  personalTaxYearEnd: { month: number; day: number };
  formTypes: Array<{
    code: string;
    name: string;
    description?: string;
    entityTypes: ClientType[];
    /** Default TAX_YEAR. ACCOUNTING_PERIOD = derived from the client's fiscal year end. */
    periodBasis?: PeriodBasis;
    deadlines: Array<{
      name: string;
      kind: DeadlineKind;
      anchor: DeadlineAnchor;
      offsetMonths?: number;
      offsetDays?: number;
      fixedMonth?: number;
      fixedDay?: number;
      yearOffset?: number;
      businessDayAdjust?: BusinessDayAdjust;
      extendable?: boolean;
      extensionOffsetMonths?: number;
      extensionOffsetDays?: number;
      validFromYear?: number;
      validToYear?: number;
    }>;
  }>;
  holidays: Array<{ date: string; name: string }>; // ISO yyyy-mm-dd
};
