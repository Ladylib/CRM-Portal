import type { PrismaClient } from "../../../src/generated/prisma/client";
import { gb } from "./gb";
import type { JurisdictionSeed } from "./types";

/** Register jurisdiction data files here. */
export const JURISDICTIONS: JurisdictionSeed[] = [gb];

/** Idempotently upsert a jurisdiction, its form types, deadline rules and holidays. */
export async function upsertJurisdiction(db: PrismaClient, j: JurisdictionSeed) {
  const base = {
    name: j.name,
    currency: j.currency,
    timezone: j.timezone,
    taxIdLabel: j.taxIdLabel,
    taxIdPattern: j.taxIdPattern ?? null,
    personalTaxYearEndMonth: j.personalTaxYearEnd.month,
    personalTaxYearEndDay: j.personalTaxYearEnd.day,
  };
  const jurisdiction = await db.jurisdiction.upsert({
    where: { code: j.code },
    create: { code: j.code, ...base },
    update: base,
  });

  for (const f of j.formTypes) {
    const formType = await db.taxFormType.upsert({
      where: { jurisdictionId_code: { jurisdictionId: jurisdiction.id, code: f.code } },
      create: { jurisdictionId: jurisdiction.id, code: f.code, ...formData(f) },
      update: formData(f),
    });
    // Upsert rules by (formType, name); rules removed from the data file are deleted
    // (existing deadlines keep their dates, their ruleId becomes null).
    for (const d of f.deadlines) {
      await db.deadlineRule.upsert({
        where: { formTypeId_name: { formTypeId: formType.id, name: d.name } },
        create: { formTypeId: formType.id, ...d },
        update: d,
      });
    }
    await db.deadlineRule.deleteMany({
      where: { formTypeId: formType.id, name: { notIn: f.deadlines.map((d) => d.name) } },
    });
  }

  for (const h of j.holidays) {
    const date = new Date(`${h.date}T00:00:00Z`);
    await db.jurisdictionHoliday.upsert({
      where: { jurisdictionId_date: { jurisdictionId: jurisdiction.id, date } },
      create: { jurisdictionId: jurisdiction.id, date, name: h.name },
      update: { name: h.name },
    });
  }
  return jurisdiction;
}

function formData(f: JurisdictionSeed["formTypes"][number]) {
  return {
    name: f.name,
    description: f.description,
    entityTypes: f.entityTypes,
    periodBasis: f.periodBasis ?? "TAX_YEAR",
  };
}
