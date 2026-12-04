import "server-only";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import type { InvoiceStatus } from "@/generated/prisma/enums";
import { recordActivity } from "@/features/activity/server/service";
import { recordAudit } from "@/features/audit/server/audit";
import { appLink, notify, portalUsersFor } from "@/features/portal/server/access";
import { addDays } from "@/lib/dates";
import { assertCan, assertStaff, type AuthContext } from "@/server/authz/guards";
import { engagementScope } from "@/server/authz/scope";
import { db, type DbTx } from "@/server/db";
import { env } from "@/server/env";
import { ConflictError, NotFoundError, ValidationError } from "@/server/errors";
import { firmToday } from "@/server/today";
import {
  decimalToHundredths,
  formatInvoiceNumber,
  formatMoney,
  hundredthsToString,
  invoiceDisplayStatus,
  invoiceTotals,
  outstandingCents,
} from "../money";
import type {
  BillingSettingsInput,
  InvoiceFilter,
  RecordPaymentInput,
  ReportRange,
  UpdateDraftInput,
} from "../schemas";

/** Statuses a portal user can see: drafts are internal and voided invoices are withdrawn. */
export const CLIENT_VISIBLE_STATUSES: InvoiceStatus[] = ["SENT", "PAID"];

function assertBillingRead(ctx: AuthContext) {
  assertStaff(ctx);
  assertCan(ctx, "billing:read");
}

function assertBillingWrite(ctx: AuthContext) {
  assertStaff(ctx);
  assertCan(ctx, "billing:write");
}

/**
 * Invoices a user may reach. Staff with billing access see all; portal users only see sent or
 * paid invoices of their linked, non-archived clients.
 */
export function invoiceScope(ctx: AuthContext): Prisma.InvoiceWhereInput {
  return ctx.kind === "staff"
    ? {}
    : {
        clientId: { in: [...ctx.clientIds] },
        client: { status: { not: "ARCHIVED" } },
        status: { in: CLIENT_VISIBLE_STATUSES },
      };
}

/** Role check for reading invoices: staff need billing:read, portal users portal:access. */
function assertInvoiceRead(ctx: AuthContext) {
  if (ctx.kind === "client") assertCan(ctx, "portal:access");
  else assertBillingRead(ctx);
}

const invoiceListSelect = {
  id: true,
  number: true,
  status: true,
  currency: true,
  issueDate: true,
  dueDate: true,
  totalCents: true,
  amountPaidCents: true,
  createdAt: true,
  clientId: true,
  client: { select: { displayName: true } },
  engagement: { select: { id: true, name: true } },
} satisfies Prisma.InvoiceSelect;

type InvoiceListRow = Prisma.InvoiceGetPayload<{ select: typeof invoiceListSelect }>;

function withDisplay<T extends InvoiceListRow>(row: T, today: Date) {
  return { ...row, displayStatus: invoiceDisplayStatus(row, today), outstandingCents: outstandingCents(row) };
}

function overdueWhere(today: Date): Prisma.InvoiceWhereInput {
  return { status: "SENT", dueDate: { lt: today } };
}

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------

/** Staff invoice list with status filter (incl. computed Overdue) and client-name search. */
export async function listInvoices(ctx: AuthContext, filter: Partial<InvoiceFilter> = {}) {
  assertBillingRead(ctx);
  const today = firmToday();
  const statusWhere: Prisma.InvoiceWhereInput =
    filter.status === "OVERDUE"
      ? overdueWhere(today)
      : filter.status === "SENT"
        ? { status: "SENT", OR: [{ dueDate: null }, { dueDate: { gte: today } }] }
        : filter.status
          ? { status: filter.status }
          : {};
  const search: Prisma.InvoiceWhereInput = filter.q
    ? {
        OR: [
          { number: { contains: filter.q, mode: "insensitive" } },
          { client: { displayName: { contains: filter.q, mode: "insensitive" } } },
        ],
      }
    : {};
  const rows = await db.invoice.findMany({
    where: { AND: [statusWhere, search, invoiceScope(ctx)] },
    orderBy: [{ createdAt: "desc" }],
    take: 200,
    select: invoiceListSelect,
  });
  return rows.map((r) => withDisplay(r, today));
}

/** Outstanding / overdue / draft totals for the billing dashboard header. */
export async function billingSummary(ctx: AuthContext) {
  assertBillingRead(ctx);
  const today = firmToday();
  const [outstanding, overdue, drafts] = await Promise.all([
    db.invoice.aggregate({
      where: { status: "SENT" },
      _sum: { totalCents: true, amountPaidCents: true },
      _count: true,
    }),
    db.invoice.aggregate({
      where: overdueWhere(today),
      _sum: { totalCents: true, amountPaidCents: true },
      _count: true,
    }),
    db.invoice.count({ where: { status: "DRAFT" } }),
  ]);
  const net = (a: typeof outstanding) => (a._sum.totalCents ?? 0) - (a._sum.amountPaidCents ?? 0);
  return {
    currency: env().BILLING_CURRENCY,
    outstandingCents: net(outstanding),
    outstandingCount: outstanding._count,
    overdueCents: net(overdue),
    overdueCount: overdue._count,
    draftCount: drafts,
  };
}

export async function listJobInvoices(ctx: AuthContext, engagementId: string) {
  assertBillingRead(ctx);
  const today = firmToday();
  const rows = await db.invoice.findMany({
    where: { engagementId },
    orderBy: { createdAt: "desc" },
    select: invoiceListSelect,
  });
  return rows.map((r) => withDisplay(r, today));
}

/** Portal: the caller's invoices across their linked clients. */
export async function listMyInvoices(ctx: AuthContext) {
  if (ctx.kind !== "client") return [];
  assertCan(ctx, "portal:access");
  const today = firmToday();
  const rows = await db.invoice.findMany({
    where: invoiceScope(ctx),
    orderBy: [{ issueDate: "desc" }, { createdAt: "desc" }],
    select: invoiceListSelect,
  });
  return rows.map((r) => withDisplay(r, today));
}

const invoiceDetailSelect = {
  ...invoiceListSelect,
  subtotalCents: true,
  taxRateBps: true,
  taxCents: true,
  notes: true,
  sentAt: true,
  paidAt: true,
  voidedAt: true,
  engagementId: true,
  createdBy: { select: { name: true } },
  client: {
    select: {
      displayName: true,
      addressLine1: true,
      addressLine2: true,
      city: true,
      region: true,
      postalCode: true,
      country: true,
    },
  },
  lines: {
    orderBy: { sortOrder: "asc" },
    select: { id: true, kind: true, description: true, quantity: true, unitPriceCents: true, amountCents: true },
  },
  payments: {
    orderBy: { createdAt: "asc" },
    select: { id: true, provider: true, amountCents: true, status: true, paidAt: true, createdAt: true },
  },
} satisfies Prisma.InvoiceSelect;

/** One invoice the caller may see (NotFound otherwise, including other clients' invoices). */
export async function getInvoice(ctx: AuthContext, invoiceId: string) {
  assertInvoiceRead(ctx);
  const inv = await db.invoice.findFirst({
    where: { AND: [{ id: invoiceId }, invoiceScope(ctx)] },
    select: invoiceDetailSelect,
  });
  if (!inv) throw new NotFoundError("Invoice");
  const today = firmToday();
  return {
    ...inv,
    // Portal users see only completed payments; staff see attempts too.
    payments: ctx.kind === "client" ? inv.payments.filter((p) => p.status === "SUCCEEDED") : inv.payments,
    lines: inv.lines.map((l) => ({ ...l, quantity: hundredthsToString(decimalToHundredths(l.quantity)) })),
    displayStatus: invoiceDisplayStatus(inv, today),
    outstandingCents: outstandingCents(inv),
    taxLabel: env().BILLING_TAX_LABEL,
  };
}
export type InvoiceDetail = Awaited<ReturnType<typeof getInvoice>>;

/** Invoice for the PDF route: same access as `getInvoice`, and the download is audited. */
export async function getInvoiceForPdf(ctx: AuthContext, invoiceId: string) {
  const inv = await getInvoice(ctx, invoiceId);
  await recordAudit({
    action: "invoice.download",
    actorId: ctx.userId,
    actorRole: ctx.role,
    entityType: "Invoice",
    entityId: inv.id,
    clientId: inv.clientId,
  });
  return inv;
}

// ---------------------------------------------------------------------------------------------
// Job billing settings and drafts
// ---------------------------------------------------------------------------------------------

async function loadBillableJob(ctx: AuthContext, engagementId: string, tx: DbTx = db) {
  const job = await tx.engagement.findFirst({
    where: { AND: [{ id: engagementId }, engagementScope(ctx)] },
    select: {
      id: true,
      name: true,
      clientId: true,
      billingType: true,
      fixedFeeCents: true,
      hourlyRateCents: true,
      client: { select: { status: true } },
    },
  });
  if (!job) throw new NotFoundError("Job");
  return job;
}

export async function getJobBilling(ctx: AuthContext, engagementId: string) {
  assertBillingRead(ctx);
  const job = await loadBillableJob(ctx, engagementId);
  return { billingType: job.billingType, fixedFeeCents: job.fixedFeeCents, hourlyRateCents: job.hourlyRateCents };
}

export async function updateBillingSettings(ctx: AuthContext, engagementId: string, input: BillingSettingsInput) {
  assertBillingWrite(ctx);
  const job = await loadBillableJob(ctx, engagementId);
  await db.$transaction(async (tx) => {
    await tx.engagement.update({
      where: { id: job.id },
      data: { billingType: input.billingType, fixedFeeCents: input.fixedFee, hourlyRateCents: input.hourlyRate },
    });
    await recordAudit(
      {
        action: "engagement.billing.update",
        actorId: ctx.userId,
        actorRole: ctx.role,
        entityType: "Engagement",
        entityId: job.id,
        clientId: job.clientId,
        metadata: { billingType: input.billingType },
      },
      { tx },
    );
  });
}

/** Creates a draft invoice for a job, prefilled with one line from its billing settings. */
export async function createInvoiceForJob(ctx: AuthContext, engagementId: string) {
  assertBillingWrite(ctx);
  const job = await loadBillableJob(ctx, engagementId);
  if (job.client.status === "ARCHIVED") throw new ValidationError("This client is archived.");

  const line =
    job.billingType === "FIXED" && job.fixedFeeCents !== null
      ? { kind: "FIXED" as const, description: `Fixed fee: ${job.name}`, q: 100, price: job.fixedFeeCents }
      : job.billingType === "HOURLY" && job.hourlyRateCents !== null
        ? {
            kind: "HOURLY" as const,
            description: `Professional services: ${job.name}`,
            q: 100,
            price: job.hourlyRateCents,
          }
        : null;
  const taxRateBps = env().BILLING_TAX_RATE_BPS;
  const totals = invoiceTotals(line ? [{ quantityHundredths: line.q, unitPriceCents: line.price }] : [], taxRateBps);

  return db.$transaction(async (tx) => {
    const inv = await tx.invoice.create({
      data: {
        clientId: job.clientId,
        engagementId: job.id,
        currency: env().BILLING_CURRENCY,
        taxRateBps,
        subtotalCents: totals.subtotalCents,
        taxCents: totals.taxCents,
        totalCents: totals.totalCents,
        createdById: ctx.userId,
        lines: line
          ? {
              create: {
                kind: line.kind,
                description: line.description,
                quantity: hundredthsToString(line.q),
                unitPriceCents: line.price,
                amountCents: totals.amounts[0]!,
              },
            }
          : undefined,
      },
      select: { id: true },
    });
    await recordAudit(
      {
        action: "invoice.create",
        actorId: ctx.userId,
        actorRole: ctx.role,
        entityType: "Invoice",
        entityId: inv.id,
        clientId: job.clientId,
      },
      { tx },
    );
    return inv;
  });
}

async function loadStaffInvoice(invoiceId: string, tx: DbTx = db) {
  const inv = await tx.invoice.findUnique({
    where: { id: invoiceId },
    select: {
      id: true,
      status: true,
      number: true,
      clientId: true,
      engagementId: true,
      taxRateBps: true,
      totalCents: true,
      amountPaidCents: true,
      currency: true,
      dueDate: true,
      _count: { select: { lines: true } },
    },
  });
  if (!inv) throw new NotFoundError("Invoice");
  return inv;
}

/** Replaces a draft's lines and notes, recomputing totals. Sent invoices are immutable. */
export async function updateDraft(ctx: AuthContext, invoiceId: string, input: UpdateDraftInput) {
  assertBillingWrite(ctx);
  const inv = await loadStaffInvoice(invoiceId);
  if (inv.status !== "DRAFT") throw new ValidationError("Only draft invoices can be edited.");
  const totals = invoiceTotals(
    input.lines.map((l) => ({ quantityHundredths: l.quantity, unitPriceCents: l.unitPrice })),
    inv.taxRateBps,
  );
  await db.$transaction(async (tx) => {
    const locked = await tx.invoice.updateMany({
      where: { id: inv.id, status: "DRAFT" }, // compare-and-set: not sent meanwhile
      data: {
        notes: input.notes,
        subtotalCents: totals.subtotalCents,
        taxCents: totals.taxCents,
        totalCents: totals.totalCents,
      },
    });
    if (locked.count !== 1) throw new ConflictError("This invoice was sent while you were editing it.");
    await tx.invoiceLineItem.deleteMany({ where: { invoiceId: inv.id } });
    await tx.invoiceLineItem.createMany({
      data: input.lines.map((l, i) => ({
        invoiceId: inv.id,
        kind: l.kind,
        description: l.description,
        quantity: hundredthsToString(l.quantity),
        unitPriceCents: l.unitPrice,
        amountCents: totals.amounts[i]!,
        sortOrder: i,
      })),
    });
    await recordAudit(
      {
        action: "invoice.update",
        actorId: ctx.userId,
        actorRole: ctx.role,
        entityType: "Invoice",
        entityId: inv.id,
        clientId: inv.clientId,
        metadata: { lines: input.lines.length },
      },
      { tx },
    );
  });
  return totals;
}

export async function deleteDraft(ctx: AuthContext, invoiceId: string) {
  assertBillingWrite(ctx);
  const inv = await loadStaffInvoice(invoiceId);
  if (inv.status !== "DRAFT") throw new ValidationError("Only drafts can be deleted. Void a sent invoice instead.");
  await db.$transaction(async (tx) => {
    const gone = await tx.invoice.deleteMany({ where: { id: inv.id, status: "DRAFT" } });
    if (gone.count !== 1) throw new ConflictError("This invoice was sent meanwhile.");
    await recordAudit(
      {
        action: "invoice.delete",
        actorId: ctx.userId,
        actorRole: ctx.role,
        entityType: "Invoice",
        entityId: inv.id,
        clientId: inv.clientId,
      },
      { tx },
    );
  });
  return { engagementId: inv.engagementId };
}

// ---------------------------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------------------------

/**
 * Sends a draft: assigns the next number for the issue year, sets issue and due dates, makes it
 * visible in the portal and emails the client's portal users.
 */
export async function sendInvoice(ctx: AuthContext, invoiceId: string) {
  assertBillingWrite(ctx);
  const inv = await loadStaffInvoice(invoiceId);
  if (inv.status !== "DRAFT") throw new ValidationError("This invoice has already been sent.");
  if (inv._count.lines === 0 || inv.totalCents <= 0) {
    throw new ValidationError("Add at least one line with a total above zero before sending.");
  }
  const client = await db.client.findUnique({ where: { id: inv.clientId }, select: { status: true } });
  if (client?.status === "ARCHIVED") throw new ValidationError("This client is archived.");

  const issueDate = firmToday();
  const dueDate = addDays(issueDate, env().BILLING_PAYMENT_TERMS_DAYS);
  const year = issueDate.getUTCFullYear();

  const number = await db.$transaction(async (tx) => {
    // Atomic per-year counter (INSERT ... ON CONFLICT DO UPDATE); rolled back with the send.
    const counter = await tx.invoiceCounter.upsert({
      where: { year },
      create: { year, lastNumber: 1 },
      update: { lastNumber: { increment: 1 } },
    });
    const number = formatInvoiceNumber(year, counter.lastNumber);
    const sent = await tx.invoice.updateMany({
      where: { id: inv.id, status: "DRAFT" },
      data: { status: "SENT", number, issueDate, dueDate, sentAt: new Date() },
    });
    if (sent.count !== 1) throw new ConflictError("This invoice has already been sent.");
    await recordAudit(
      {
        action: "invoice.send",
        actorId: ctx.userId,
        actorRole: ctx.role,
        entityType: "Invoice",
        entityId: inv.id,
        clientId: inv.clientId,
        metadata: { number },
      },
      { tx },
    );
    await recordActivity(
      {
        clientId: inv.clientId,
        engagementId: inv.engagementId ?? undefined,
        actorId: ctx.userId,
        type: "invoice.sent",
        summary: `Invoice ${number} sent (${formatMoney(inv.totalCents, inv.currency)})`,
        metadata: { invoiceId: inv.id },
      },
      tx,
    );
    return number;
  });

  const recipients = await portalUsersFor(inv.clientId);
  await notify(
    recipients.map((u) => u.email),
    `New invoice ${number}`,
    `Your accountant has sent you invoice ${number}. Sign in to your client portal to view or pay it:\n\n${appLink(`/portal/invoices/${inv.id}`)}`,
  );
  return { number };
}

/** Withdraws a sent invoice that has had no payments. The number stays used (no gaps reused). */
export async function voidInvoice(ctx: AuthContext, invoiceId: string) {
  assertBillingWrite(ctx);
  const inv = await loadStaffInvoice(invoiceId);
  if (inv.status !== "SENT") throw new ValidationError("Only sent, unpaid invoices can be voided.");
  if (inv.amountPaidCents > 0) throw new ValidationError("This invoice has payments recorded against it.");
  await db.$transaction(async (tx) => {
    const done = await tx.invoice.updateMany({
      where: { id: inv.id, status: "SENT", amountPaidCents: 0 },
      data: { status: "VOID", voidedAt: new Date() },
    });
    if (done.count !== 1) throw new ConflictError("This invoice changed meanwhile. Reload and try again.");
    // Abandon open checkouts so a late success can't land on a void invoice unnoticed.
    await tx.payment.updateMany({ where: { invoiceId: inv.id, status: "PENDING" }, data: { status: "FAILED" } });
    await recordAudit(
      {
        action: "invoice.void",
        actorId: ctx.userId,
        actorRole: ctx.role,
        entityType: "Invoice",
        entityId: inv.id,
        clientId: inv.clientId,
        metadata: { number: inv.number },
      },
      { tx },
    );
    await recordActivity(
      {
        clientId: inv.clientId,
        engagementId: inv.engagementId ?? undefined,
        actorId: ctx.userId,
        type: "invoice.voided",
        summary: `Invoice ${inv.number} voided`,
        metadata: { invoiceId: inv.id },
      },
      tx,
    );
  });
}

/**
 * Adds a succeeded payment to a sent invoice and marks it paid once fully settled. Shared by
 * manual payments and provider events; must run inside the caller's transaction.
 */
export async function settlePayment(
  tx: DbTx,
  invoiceId: string,
  amountCents: number,
  paidAt: Date,
  actor: { actorId: string | null; actorRole: AuthContext["role"] | null },
) {
  const inv = await tx.invoice.update({
    where: { id: invoiceId },
    data: { amountPaidCents: { increment: amountCents } },
    select: {
      id: true,
      status: true,
      number: true,
      clientId: true,
      engagementId: true,
      totalCents: true,
      amountPaidCents: true,
    },
  });
  let paid = false;
  if (inv.status === "SENT" && inv.amountPaidCents >= inv.totalCents) {
    const moved = await tx.invoice.updateMany({
      where: { id: inv.id, status: "SENT" },
      data: { status: "PAID", paidAt },
    });
    paid = moved.count === 1;
  }
  if (paid) {
    await recordAudit(
      {
        action: "invoice.paid",
        actorId: actor.actorId,
        actorRole: actor.actorRole,
        entityType: "Invoice",
        entityId: inv.id,
        clientId: inv.clientId,
        metadata: { number: inv.number },
      },
      { tx },
    );
    await recordActivity(
      {
        clientId: inv.clientId,
        engagementId: inv.engagementId ?? undefined,
        actorId: actor.actorId,
        type: "invoice.paid",
        summary: `Invoice ${inv.number} paid`,
        metadata: { invoiceId: inv.id },
      },
      tx,
    );
  }
  return { paid };
}

/** Staff: record a payment received outside the portal (bank transfer, cheque). */
export async function recordManualPayment(ctx: AuthContext, invoiceId: string, input: RecordPaymentInput) {
  assertBillingWrite(ctx);
  const inv = await loadStaffInvoice(invoiceId);
  if (inv.status !== "SENT") throw new ValidationError("Payments can only be recorded against sent, unpaid invoices.");
  const due = outstandingCents(inv);
  if (input.amount > due) {
    throw new ValidationError(`That's more than the ${formatMoney(due, inv.currency)} outstanding.`, {
      amount: ["Enter at most the outstanding amount."],
    });
  }
  if (input.paidOn.getTime() > firmToday().getTime()) {
    throw new ValidationError("The payment date can't be in the future.", { paidOn: ["Enter today or earlier."] });
  }
  return db.$transaction(async (tx) => {
    // Compare-and-set on the paid amount so two people can't both record the last payment.
    const guard = await tx.invoice.updateMany({
      where: { id: inv.id, status: "SENT", amountPaidCents: inv.amountPaidCents },
      data: { updatedAt: new Date() },
    });
    if (guard.count !== 1) throw new ConflictError("This invoice changed meanwhile. Reload and try again.");
    const payment = await tx.payment.create({
      data: {
        invoiceId: inv.id,
        provider: "manual",
        providerRef: `manual_${randomUUID()}`,
        amountCents: input.amount,
        status: "SUCCEEDED",
        paidAt: input.paidOn,
      },
      select: { id: true },
    });
    await recordAudit(
      {
        action: "payment.record",
        actorId: ctx.userId,
        actorRole: ctx.role,
        entityType: "Payment",
        entityId: payment.id,
        clientId: inv.clientId,
        // The free-text reference is deliberately not audited (it may hold bank details).
        metadata: { invoiceId: inv.id, amountCents: input.amount, provider: "manual" },
      },
      { tx },
    );
    return settlePayment(tx, inv.id, input.amount, input.paidOn, { actorId: ctx.userId, actorRole: ctx.role });
  });
}

// ---------------------------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------------------------

export type RevenueRow = {
  clientId: string;
  clientName: string;
  invoiceCount: number;
  invoicedCents: number;
  paidCents: number;
  outstandingCents: number;
  overdueCents: number;
};

/**
 * Revenue by client for invoices issued in the range (sent or paid; drafts and voids excluded).
 * Amounts are net of nothing: "invoiced" is invoice totals including tax.
 */
export async function revenueByClient(ctx: AuthContext, range: ReportRange) {
  assertBillingRead(ctx);
  const today = firmToday();
  const where: Prisma.InvoiceWhereInput = {
    status: { in: ["SENT", "PAID"] },
    issueDate: { ...(range.from ? { gte: range.from } : {}), ...(range.to ? { lte: range.to } : {}) },
  };
  const [all, overdue] = await Promise.all([
    db.invoice.groupBy({
      by: ["clientId"],
      where,
      _sum: { totalCents: true, amountPaidCents: true },
      _count: { _all: true },
    }),
    db.invoice.groupBy({
      by: ["clientId"],
      where: { AND: [where, overdueWhere(today)] },
      _sum: { totalCents: true, amountPaidCents: true },
    }),
  ]);
  const clients = await db.client.findMany({
    where: { id: { in: all.map((g) => g.clientId) } },
    select: { id: true, displayName: true },
  });
  const names = new Map(clients.map((c) => [c.id, c.displayName]));
  const overdueBy = new Map(overdue.map((g) => [g.clientId, (g._sum.totalCents ?? 0) - (g._sum.amountPaidCents ?? 0)]));
  const rows: RevenueRow[] = all
    .map((g) => {
      const invoiced = g._sum.totalCents ?? 0;
      const paid = g._sum.amountPaidCents ?? 0;
      return {
        clientId: g.clientId,
        clientName: names.get(g.clientId) ?? "Unknown client",
        invoiceCount: g._count._all,
        invoicedCents: invoiced,
        paidCents: paid,
        outstandingCents: Math.max(0, invoiced - paid),
        overdueCents: Math.max(0, overdueBy.get(g.clientId) ?? 0),
      };
    })
    .sort((a, b) => b.invoicedCents - a.invoicedCents || a.clientName.localeCompare(b.clientName));
  const totals = rows.reduce(
    (t, r) => ({
      invoiceCount: t.invoiceCount + r.invoiceCount,
      invoicedCents: t.invoicedCents + r.invoicedCents,
      paidCents: t.paidCents + r.paidCents,
      outstandingCents: t.outstandingCents + r.outstandingCents,
      overdueCents: t.overdueCents + r.overdueCents,
    }),
    { invoiceCount: 0, invoicedCents: 0, paidCents: 0, outstandingCents: 0, overdueCents: 0 },
  );
  return { currency: env().BILLING_CURRENCY, rows, totals };
}
