import type { PrismaClient } from "../../src/generated/prisma/client";
import type { ClientType, EngagementStatus, Role } from "../../src/generated/prisma/enums";
import { defaultEngagementName, defaultPeriod, generateDeadlines } from "../../src/features/deadlines/engine";
import { addDays, toIsoDate, todayIn } from "../../src/lib/dates";
import { formatInvoiceNumber, invoiceTotals } from "../../src/features/billing/money";
import { hashPassword } from "../../src/features/auth/server/password";
import { blindIndex, encryptField } from "../../src/server/crypto";

/**
 * Demo users and clients for local development. All passwords = SEED_PASSWORD (.env).
 * partner@demo.test and reviewer@demo.test have MFA pre-enrolled with E2E_TOTP_SECRET (for e2e tests / quick dev login);
 * other staff enrol MFA on first sign-in.
 */
export const DEMO_USERS: Array<{ email: string; name: string; role: Role; mfa?: boolean }> = [
  { email: "partner@demo.test", name: "Pat Partner", role: "PARTNER", mfa: true },
  { email: "preparer@demo.test", name: "Priya Preparer", role: "PREPARER" },
  { email: "reviewer@demo.test", name: "Rachel Reviewer", role: "PREPARER", mfa: true },
  { email: "admin@demo.test", name: "Alex Admin", role: "ADMIN" },
  { email: "client.smith@demo.test", name: "John Smith", role: "CLIENT" },
  { email: "client.jones@demo.test", name: "Morgan Jones", role: "CLIENT" },
];

type DemoClient = {
  displayName: string;
  type: ClientType;
  taxId: string;
  firstName?: string;
  lastName?: string;
  legalName?: string;
  fiscalYearEnd?: { month: number; day: number };
  email?: string;
  portalUsers: string[];
  tags?: string[];
};

const DEMO_CLIENTS: DemoClient[] = [
  {
    displayName: "John Smith",
    type: "INDIVIDUAL",
    taxId: "1234567890",
    firstName: "John",
    lastName: "Smith",
    email: "client.smith@demo.test",
    portalUsers: ["client.smith@demo.test"],
    tags: ["VIP"],
  },
  {
    displayName: "Jane Smith",
    type: "INDIVIDUAL",
    taxId: "2345678901",
    firstName: "Jane",
    lastName: "Smith",
    portalUsers: [],
  },
  {
    displayName: "Smith Trading Ltd",
    type: "COMPANY",
    taxId: "3456789012",
    legalName: "Smith Trading Limited",
    fiscalYearEnd: { month: 3, day: 31 },
    portalUsers: ["client.smith@demo.test"],
  },
  {
    displayName: "Jones Family Trust",
    type: "TRUST",
    taxId: "4567890123",
    legalName: "The Jones Family Trust",
    portalUsers: ["client.jones@demo.test"],
    tags: ["New client 2026"],
  },
  {
    displayName: "Patel & Co LLP",
    type: "PARTNERSHIP",
    taxId: "5678901234",
    legalName: "Patel & Co LLP",
    portalUsers: [],
  },
];

const DOCUMENT_CATEGORIES = [
  ["ID", "Identity documents"],
  ["EMPLOYMENT", "Employment income (P60, P45, P11D)"],
  ["BANK", "Bank and interest statements"],
  ["DIVIDENDS", "Dividend vouchers"],
  ["PROPERTY", "Rental property income and expenses"],
  ["PENSION", "Pension contributions and income"],
  ["ACCOUNTS", "Business accounts and records"],
  ["CORRESPONDENCE", "Tax authority correspondence"],
  ["SIGNED", "Signed returns and engagement letters"],
  ["OTHER", "Other"],
] as const;

export async function seedDemo(
  db: PrismaClient,
  opts: { password: string; totpSecret?: string; jurisdictionId: string },
) {
  const passwordHash = await hashPassword(opts.password);
  const users = new Map<string, string>();

  for (const u of DEMO_USERS) {
    const mfa =
      u.mfa && opts.totpSecret ? { mfaSecretEnc: encryptField(opts.totpSecret), mfaEnabledAt: new Date() } : {};
    const user = await db.user.upsert({
      where: { email: u.email },
      create: { email: u.email, name: u.name, role: u.role, passwordHash, ...mfa },
      update: {
        name: u.name,
        role: u.role,
        passwordHash,
        isActive: true,
        failedLogins: 0,
        lockedUntil: null,
        mfaLastUsedStep: null,
        ...mfa,
      },
    });
    users.set(u.email, user.id);
  }

  for (const [i, [code, name]] of DOCUMENT_CATEGORIES.entries()) {
    await db.documentCategory.upsert({
      where: { code },
      create: { code, name, sortOrder: i },
      update: { name, sortOrder: i },
    });
  }

  const partnerId = users.get("partner@demo.test")!;
  const clientIds = new Map<string, string>();

  for (const c of DEMO_CLIENTS) {
    const existing = await db.client.findFirst({ where: { displayName: c.displayName } });
    const data = {
      type: c.type,
      displayName: c.displayName,
      firstName: c.firstName,
      lastName: c.lastName,
      legalName: c.legalName,
      email: c.email,
      jurisdictionId: opts.jurisdictionId,
      fiscalYearEndMonth: c.fiscalYearEnd?.month,
      fiscalYearEndDay: c.fiscalYearEnd?.day,
      taxIdEnc: encryptField(c.taxId),
      taxIdLast4: c.taxId.slice(-4),
      taxIdHash: blindIndex(c.taxId),
      managerId: partnerId,
      country: "GB",
    };
    const client = existing
      ? await db.client.update({ where: { id: existing.id }, data })
      : await db.client.create({ data });
    clientIds.set(c.displayName, client.id);

    for (const email of c.portalUsers) {
      const userId = users.get(email)!;
      await db.clientPortalAccess.upsert({
        where: { userId_clientId: { userId, clientId: client.id } },
        create: { userId, clientId: client.id, grantedById: partnerId },
        update: {},
      });
    }

    for (const tagName of c.tags ?? []) {
      const tag = await db.tag.upsert({ where: { name: tagName }, create: { name: tagName }, update: {} });
      await db.clientTag.upsert({
        where: { clientId_tagId: { clientId: client.id, tagId: tag.id } },
        create: { clientId: client.id, tagId: tag.id },
        update: {},
      });
    }
  }

  const rel = async (from: string, to: string, type: "SPOUSE" | "DIRECTOR") => {
    const fromClientId = clientIds.get(from)!;
    const toClientId = clientIds.get(to)!;
    await db.clientRelationship.upsert({
      where: { fromClientId_toClientId_type: { fromClientId, toClientId, type } },
      create: { fromClientId, toClientId, type },
      update: {},
    });
  };
  await rel("John Smith", "Jane Smith", "SPOUSE");
  await rel("John Smith", "Smith Trading Ltd", "DIRECTOR");

  await seedEngagements(db, users, clientIds);
  await seedPortalDemo(db, users, clientIds);
  await seedBillingDemo(db, users, clientIds);
  return { users, clientIds };
}

type DemoJob = {
  client: string;
  form: string;
  taxYear: number;
  status: EngagementStatus;
  preparer?: string;
  reviewer?: string;
  preparedBy?: string;
  reviewedBy?: string;
  /** Leave past-due deadlines open (to demo overdue work). Otherwise they're seeded as done. */
  keepOverdue?: boolean;
};

const DEMO_JOBS: DemoJob[] = [
  {
    client: "John Smith",
    form: "SA100",
    taxYear: 2026,
    status: "IN_PREPARATION",
    preparer: "preparer@demo.test",
    reviewer: "reviewer@demo.test",
  },
  {
    client: "Jane Smith",
    form: "SA100",
    taxYear: 2025,
    status: "IN_PREPARATION",
    preparer: "preparer@demo.test",
    reviewer: "partner@demo.test",
    keepOverdue: true,
  },
  {
    client: "Smith Trading Ltd",
    form: "CT600",
    taxYear: 2026,
    status: "AWAITING_DOCUMENTS",
    preparer: "reviewer@demo.test",
    reviewer: "partner@demo.test",
  },
  {
    client: "Jones Family Trust",
    form: "SA900",
    taxYear: 2026,
    status: "IN_REVIEW",
    preparer: "preparer@demo.test",
    reviewer: "reviewer@demo.test",
    preparedBy: "preparer@demo.test",
  },
  {
    client: "Jones Family Trust",
    form: "SA900",
    taxYear: 2025,
    status: "FILED",
    preparer: "preparer@demo.test",
    reviewer: "partner@demo.test",
    preparedBy: "preparer@demo.test",
    reviewedBy: "partner@demo.test",
  },
  {
    client: "Patel & Co LLP",
    form: "SA800",
    taxYear: 2026,
    status: "READY_TO_SIGN",
    preparer: "reviewer@demo.test",
    reviewer: "partner@demo.test",
    preparedBy: "reviewer@demo.test",
    reviewedBy: "partner@demo.test",
  },
];

/**
 * Portal demo: a document checklist on Smith Trading's accounts job and a conversation on John
 * Smith's return (client.smith@demo.test sees both). Created once; re-seeding leaves them alone.
 */
async function seedPortalDemo(db: PrismaClient, users: Map<string, string>, clientIds: Map<string, string>) {
  const job = async (client: string, form: string, taxYear: number) =>
    db.engagement.findFirst({ where: { clientId: clientIds.get(client)!, taxYear, formType: { code: form } } });
  const category = async (code: string) => (await db.documentCategory.findUniqueOrThrow({ where: { code } })).id;

  const trading = await job("Smith Trading Ltd", "CT600", 2026);
  if (trading && !(await db.documentRequest.findFirst({ where: { engagementId: trading.id } }))) {
    await db.documentRequest.create({
      data: {
        engagementId: trading.id,
        title: "Records for your company accounts",
        message: "Please upload these so we can prepare the accounts and corporation tax return.",
        createdById: users.get("reviewer@demo.test")!,
        sentAt: new Date(),
        items: {
          create: [
            { label: "Business bank statements for the year", categoryId: await category("BANK"), sortOrder: 0 },
            { label: "Sales and purchase invoices", categoryId: await category("ACCOUNTS"), sortOrder: 1 },
            { label: "Payroll summary", categoryId: await category("OTHER"), required: false, sortOrder: 2 },
          ],
        },
      },
    });
  }

  const john = await job("John Smith", "SA100", 2026);
  if (john && !(await db.messageThread.findFirst({ where: { engagementId: john.id } }))) {
    await db.messageThread.create({
      data: {
        engagementId: john.id,
        subject: "Your 2025/26 return",
        messages: {
          create: {
            authorId: users.get("preparer@demo.test")!,
            body: "Hi John, we've started on your return. Did you have any income from property this year?",
          },
        },
      },
    });
  }
}

type DemoInvoice = {
  client: string;
  form: string;
  taxYear: number;
  fee: { type: "FIXED" | "HOURLY"; cents: number };
  /** Days ago it was issued; omitted = draft. */
  issuedDaysAgo?: number;
  paid?: boolean;
};

const DEMO_INVOICES: DemoInvoice[] = [
  {
    client: "Jones Family Trust",
    form: "SA900",
    taxYear: 2025,
    fee: { type: "FIXED", cents: 90000 },
    issuedDaysAgo: 60,
    paid: true,
  },
  { client: "Jane Smith", form: "SA100", taxYear: 2025, fee: { type: "FIXED", cents: 45000 }, issuedDaysAgo: 45 },
  { client: "John Smith", form: "SA100", taxYear: 2026, fee: { type: "FIXED", cents: 45000 }, issuedDaysAgo: 3 },
  { client: "Smith Trading Ltd", form: "CT600", taxYear: 2026, fee: { type: "FIXED", cents: 150000 } },
  { client: "Jones Family Trust", form: "SA900", taxYear: 2026, fee: { type: "HOURLY", cents: 12000 } },
];

/**
 * Billing settings on demo jobs plus a paid, an overdue, a due and a draft invoice. Skipped when
 * any invoice exists (idempotent). Numbers come from the same per-year counter as the app.
 */
async function seedBillingDemo(db: PrismaClient, users: Map<string, string>, clientIds: Map<string, string>) {
  const createdById = users.get("partner@demo.test")!;
  const today = todayIn(process.env.FIRM_TIMEZONE ?? "Europe/London");
  const taxRateBps = Number(process.env.BILLING_TAX_RATE_BPS ?? 2000);
  const currency = process.env.BILLING_CURRENCY ?? "GBP";
  const hasInvoices = (await db.invoice.count()) > 0;

  for (const d of DEMO_INVOICES) {
    const job = await db.engagement.findFirst({
      where: { clientId: clientIds.get(d.client)!, taxYear: d.taxYear, formType: { code: d.form } },
    });
    if (!job) continue;
    await db.engagement.update({
      where: { id: job.id },
      data:
        d.fee.type === "FIXED"
          ? { billingType: "FIXED", fixedFeeCents: d.fee.cents }
          : { billingType: "HOURLY", hourlyRateCents: d.fee.cents },
    });
    if (hasInvoices) continue;

    const quantityHundredths = d.fee.type === "FIXED" ? 100 : 350;
    const totals = invoiceTotals([{ quantityHundredths, unitPriceCents: d.fee.cents }], taxRateBps);
    const issueDate = d.issuedDaysAgo === undefined ? null : addDays(today, -d.issuedDaysAgo);
    let number: string | null = null;
    if (issueDate) {
      const year = issueDate.getUTCFullYear();
      const counter = await db.invoiceCounter.upsert({
        where: { year },
        create: { year, lastNumber: 1 },
        update: { lastNumber: { increment: 1 } },
      });
      number = formatInvoiceNumber(year, counter.lastNumber);
    }
    const sentAt = issueDate ? new Date(issueDate.getTime() + 10 * 3_600_000) : null;
    await db.invoice.create({
      data: {
        number,
        clientId: job.clientId,
        engagementId: job.id,
        status: !issueDate ? "DRAFT" : d.paid ? "PAID" : "SENT",
        currency,
        issueDate,
        dueDate: issueDate ? addDays(issueDate, 30) : null,
        subtotalCents: totals.subtotalCents,
        taxRateBps,
        taxCents: totals.taxCents,
        totalCents: totals.totalCents,
        amountPaidCents: d.paid ? totals.totalCents : 0,
        sentAt,
        paidAt: d.paid && issueDate ? addDays(issueDate, 12) : null,
        createdById,
        lines: {
          create: {
            kind: d.fee.type,
            description: d.fee.type === "FIXED" ? `Fixed fee: ${job.name}` : `Trust administration: ${job.name}`,
            quantity: (quantityHundredths / 100).toString(),
            unitPriceCents: d.fee.cents,
            amountCents: totals.amounts[0]!,
          },
        },
        payments:
          d.paid && issueDate
            ? {
                create: {
                  provider: "manual",
                  providerRef: `seed_${job.id}`,
                  amountCents: totals.totalCents,
                  status: "SUCCEEDED",
                  paidAt: addDays(issueDate, 12),
                },
              }
            : undefined,
      },
    });
  }
}

/** Demo jobs with deadlines generated by the real engine. Creates missing jobs only (idempotent). */
async function seedEngagements(db: PrismaClient, users: Map<string, string>, clientIds: Map<string, string>) {
  const partnerId = users.get("partner@demo.test")!;
  const now = new Date();
  for (const job of DEMO_JOBS) {
    const client = await db.client.findUniqueOrThrow({
      where: { id: clientIds.get(job.client)! },
      include: { jurisdiction: { include: { holidays: true } } },
    });
    const formType = await db.taxFormType.findFirstOrThrow({
      where: { jurisdictionId: client.jurisdictionId, code: job.form },
      include: { deadlineRules: true },
    });
    const key = { clientId: client.id, formTypeId: formType.id, taxYear: job.taxYear };
    if (await db.engagement.findUnique({ where: { clientId_formTypeId_taxYear: key } })) continue;

    const period = defaultPeriod({
      basis: formType.periodBasis,
      taxYear: job.taxYear,
      taxYearEnd: {
        month: client.jurisdiction.personalTaxYearEndMonth,
        day: client.jurisdiction.personalTaxYearEndDay,
      },
      fiscalYearEnd:
        client.fiscalYearEndMonth && client.fiscalYearEndDay
          ? { month: client.fiscalYearEndMonth, day: client.fiscalYearEndDay }
          : null,
    })!;
    const today = todayIn(client.jurisdiction.timezone);
    const holidays = new Set(client.jurisdiction.holidays.map((h) => toIsoDate(h.date)));
    const filed = job.status === "FILED" || job.status === "CLOSED";
    const deadlines = generateDeadlines(
      formType.deadlineRules,
      { periodEnd: period.periodEnd, taxYear: job.taxYear },
      holidays,
    ).map((d) => {
      const done = filed ? d.kind === "FILING" || d.dueDate < today : !job.keepOverdue && d.dueDate < today;
      return {
        ruleId: d.ruleId,
        name: d.name,
        kind: d.kind,
        originalDueDate: d.dueDate,
        dueDate: d.dueDate,
        ...(done ? { status: "COMPLETED" as const, completedAt: now } : {}),
      };
    });
    const id = (email?: string) => (email ? users.get(email)! : undefined);
    await db.engagement.create({
      data: {
        ...key,
        ...period,
        name: defaultEngagementName(formType.code, period.periodStart, period.periodEnd),
        status: job.status,
        preparerId: id(job.preparer),
        reviewerId: id(job.reviewer),
        partnerId,
        preparedById: id(job.preparedBy),
        preparedAt: job.preparedBy ? now : undefined,
        reviewedById: id(job.reviewedBy),
        reviewedAt: job.reviewedBy ? now : undefined,
        filedAt: filed ? now : undefined,
        filingReference: filed ? "DEMO-0001" : undefined,
        deadlines: { create: deadlines },
        statusChanges: { create: { toStatus: job.status, changedById: partnerId, comment: "Demo data" } },
      },
    });
  }
}
