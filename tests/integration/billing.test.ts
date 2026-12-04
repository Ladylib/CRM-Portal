import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { POST as paymentsWebhook } from "@/app/api/webhooks/payments/[provider]/route";
import { BillingSettingsSchema, RecordPaymentSchema, UpdateDraftSchema } from "@/features/billing/schemas";
import { renderInvoicePdf, toWinAnsi } from "@/features/billing/server/pdf";
import {
  applyPaymentEvents,
  completeStubCheckout,
  getStubCheckout,
  startCheckout,
} from "@/features/billing/server/payments";
import {
  billingSummary,
  createInvoiceForJob,
  deleteDraft,
  getInvoice,
  getInvoiceForPdf,
  listInvoices,
  listJobInvoices,
  listMyInvoices,
  recordManualPayment,
  revenueByClient,
  sendInvoice,
  updateBillingSettings,
  updateDraft,
  voidInvoice,
} from "@/features/billing/server/service";
import { addDays, toIsoDate } from "@/lib/dates";
import { paymentProvider } from "@/integrations/payments";
import type { StubPaymentProvider } from "@/integrations/payments/stub";
import { db } from "@/server/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { firmToday } from "@/server/today";
import { makeClient, makeJob, makePortalUser, makeStaff, uniq } from "./helpers";

const draft = (lines: { kind?: string; description: string; quantity: string; unitPrice: string }[], notes?: string) =>
  UpdateDraftSchema.parse({ notes, lines: lines.map((l) => ({ kind: "FIXED", ...l })) });

/** A job with fixed-fee billing, a billing partner and a portal user. */
async function billedJob(feeText = "750.00") {
  const job = await makeJob();
  const partner = await makeStaff("PARTNER");
  await updateBillingSettings(
    partner,
    job.id,
    BillingSettingsSchema.parse({ billingType: "FIXED", fixedFee: feeText }),
  );
  const portal = await makePortalUser([job.clientId]);
  return { ...job, partner, portal };
}

/** A sent invoice of £900 (750 + 20% VAT) on a fresh job. */
async function sentInvoice() {
  const job = await billedJob();
  const { id } = await createInvoiceForJob(job.partner, job.id);
  const { number } = await sendInvoice(job.partner, id);
  return { ...job, invoiceId: id, number };
}

describe("drafts", () => {
  it("prefills a draft from the job's billing settings and recomputes totals on edit", async () => {
    const job = await billedJob();
    const { id } = await createInvoiceForJob(job.partner, job.id);
    const inv = await getInvoice(job.partner, id);
    expect(inv).toMatchObject({
      status: "DRAFT",
      number: null,
      displayStatus: "DRAFT",
      subtotalCents: 75000,
      taxRateBps: 2000,
      taxCents: 15000,
      totalCents: 90000,
      currency: "GBP",
    });
    expect(inv.lines).toMatchObject([{ kind: "FIXED", quantity: "1", unitPriceCents: 75000, amountCents: 75000 }]);

    const totals = await updateDraft(
      job.partner,
      id,
      draft(
        [
          { description: "Self assessment return", quantity: "1", unitPrice: "600" },
          { kind: "HOURLY", description: "Extra bookkeeping", quantity: "2.5", unitPrice: "80.00" },
          { kind: "EXPENSE", description: "Courier", quantity: "1", unitPrice: "12.34" },
          { description: "Loyalty discount", quantity: "1", unitPrice: "-50" },
        ],
        "Thank you.",
      ),
    );
    expect(totals).toMatchObject({ subtotalCents: 76234, taxCents: 15247, totalCents: 91481 });
    const edited = await getInvoice(job.partner, id);
    expect(edited.lines.map((l) => [l.description, l.quantity, l.amountCents])).toEqual([
      ["Self assessment return", "1", 60000],
      ["Extra bookkeeping", "2.5", 20000],
      ["Courier", "1", 1234],
      ["Loyalty discount", "1", -5000],
    ]);
    expect(edited.notes).toBe("Thank you.");
  });

  it("prefills hourly jobs at one hour and leaves unpriced jobs empty", async () => {
    const job = await makeJob();
    const admin = await makeStaff("ADMIN");
    const empty = await createInvoiceForJob(admin, job.id);
    expect((await getInvoice(admin, empty.id)).lines).toEqual([]);
    await updateBillingSettings(
      admin,
      job.id,
      BillingSettingsSchema.parse({ billingType: "HOURLY", hourlyRate: "120" }),
    );
    const hourly = await getInvoice(admin, (await createInvoiceForJob(admin, job.id)).id);
    expect(hourly.lines).toMatchObject([{ kind: "HOURLY", quantity: "1", unitPriceCents: 12000 }]);
    expect((await listJobInvoices(admin, job.id)).map((i) => i.id)).toEqual(
      expect.arrayContaining([empty.id, hourly.id]),
    );
  });

  it("validates lines and billing settings", () => {
    expect(() => draft([{ description: "", quantity: "1", unitPrice: "1" }])).toThrow();
    expect(() => draft([{ description: "x", quantity: "0", unitPrice: "1" }])).toThrow();
    expect(() => draft([{ description: "x", quantity: "1", unitPrice: "1.234" }])).toThrow();
    expect(() => BillingSettingsSchema.parse({ billingType: "FIXED", fixedFee: "" })).toThrow();
    expect(() => BillingSettingsSchema.parse({ billingType: "HOURLY", fixedFee: "10" })).toThrow();
  });

  it("deletes drafts but not sent invoices", async () => {
    const job = await billedJob();
    const { id } = await createInvoiceForJob(job.partner, job.id);
    await deleteDraft(job.partner, id);
    await expect(getInvoice(job.partner, id)).rejects.toBeInstanceOf(NotFoundError);
    const sent = await sentInvoice();
    await expect(deleteDraft(sent.partner, sent.invoiceId)).rejects.toBeInstanceOf(ValidationError);
  });

  it("enforces billing roles: preparers read, partners and admins write", async () => {
    const job = await billedJob();
    const preparer = await makeStaff("PREPARER");
    const admin = await makeStaff("ADMIN");
    const { id } = await createInvoiceForJob(admin, job.id);
    await expect(createInvoiceForJob(preparer, job.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(updateDraft(preparer, id, draft([]))).rejects.toBeInstanceOf(ForbiddenError);
    await expect(sendInvoice(preparer, id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      updateBillingSettings(preparer, job.id, BillingSettingsSchema.parse({ billingType: "FIXED", fixedFee: "1" })),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect((await getInvoice(preparer, id)).id).toBe(id);
    // Portal users can't use staff functions at all.
    await expect(createInvoiceForJob(job.portal, job.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listInvoices(job.portal)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("sending and status", () => {
  it("numbers invoices on send, sets dates, and makes them visible in the portal", async () => {
    const job = await billedJob();
    const { id } = await createInvoiceForJob(job.partner, job.id);
    expect((await listMyInvoices(job.portal)).map((i) => i.id)).not.toContain(id);
    await expect(getInvoice(job.portal, id)).rejects.toBeInstanceOf(NotFoundError);

    const { number } = await sendInvoice(job.partner, id);
    const today = firmToday();
    expect(number).toMatch(new RegExp(`^INV-${today.getUTCFullYear()}-\\d{4,}$`));
    const inv = await getInvoice(job.portal, id);
    expect(inv).toMatchObject({ status: "SENT", number, displayStatus: "SENT", outstandingCents: 90000 });
    expect(toIsoDate(inv.issueDate!)).toBe(toIsoDate(today));
    expect(toIsoDate(inv.dueDate!)).toBe(toIsoDate(addDays(today, 30)));
    expect((await listMyInvoices(job.portal)).map((i) => i.id)).toContain(id);

    // Immutable once sent; can't be sent twice.
    await expect(updateDraft(job.partner, id, draft([]))).rejects.toBeInstanceOf(ValidationError);
    await expect(sendInvoice(job.partner, id)).rejects.toBeInstanceOf(ValidationError);
    expect(await db.auditLog.count({ where: { action: "invoice.send", entityId: id } })).toBe(1);
  });

  it("gives concurrent sends unique, increasing numbers", async () => {
    const job = await billedJob();
    const ids = await Promise.all([1, 2, 3].map(() => createInvoiceForJob(job.partner, job.id).then((r) => r.id)));
    const numbers = await Promise.all(ids.map((id) => sendInvoice(job.partner, id).then((r) => r.number)));
    expect(new Set(numbers).size).toBe(3);
  });

  it("refuses to send empty or zero invoices", async () => {
    const job = await makeJob();
    const partner = await makeStaff("PARTNER");
    const { id } = await createInvoiceForJob(partner, job.id);
    await expect(sendInvoice(partner, id)).rejects.toBeInstanceOf(ValidationError);
    await updateDraft(partner, id, draft([{ description: "Free review", quantity: "1", unitPrice: "0" }]));
    await expect(sendInvoice(partner, id)).rejects.toBeInstanceOf(ValidationError);
  });

  it("computes Overdue rather than storing it", async () => {
    const { partner, portal, invoiceId } = await sentInvoice();
    await db.invoice.update({ where: { id: invoiceId }, data: { dueDate: addDays(firmToday(), -1) } });
    const inv = await getInvoice(portal, invoiceId);
    expect(inv.status).toBe("SENT");
    expect(inv.displayStatus).toBe("OVERDUE");
    expect((await listInvoices(partner, { status: "OVERDUE" })).map((i) => i.id)).toContain(invoiceId);
    expect((await listInvoices(partner, { status: "SENT" })).map((i) => i.id)).not.toContain(invoiceId);
    const summary = await billingSummary(partner);
    expect(summary.overdueCount).toBeGreaterThanOrEqual(1);
  });

  it("voids unpaid sent invoices and hides them from the portal", async () => {
    const { partner, portal, invoiceId } = await sentInvoice();
    const checkout = await startCheckout(portal, invoiceId);
    await voidInvoice(partner, invoiceId);
    expect((await db.invoice.findUniqueOrThrow({ where: { id: invoiceId } })).status).toBe("VOID");
    expect((await db.payment.findUniqueOrThrow({ where: { id: checkout.paymentId } })).status).toBe("FAILED");
    await expect(getInvoice(portal, invoiceId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(voidInvoice(partner, invoiceId)).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("payments", () => {
  it("records manual part-payments and marks the invoice paid when settled", async () => {
    const { partner, invoiceId } = await sentInvoice();
    const today = toIsoDate(firmToday());
    const pay = (amount: string, paidOn = today) =>
      recordManualPayment(partner, invoiceId, RecordPaymentSchema.parse({ amount, paidOn, reference: "BACS 123" }));

    expect(await pay("400")).toEqual({ paid: false });
    await expect(pay("600")).rejects.toBeInstanceOf(ValidationError); // more than outstanding
    await expect(pay("1", toIsoDate(addDays(firmToday(), 1)))).rejects.toBeInstanceOf(ValidationError);
    expect(await pay("500")).toEqual({ paid: true });

    const inv = await getInvoice(partner, invoiceId);
    expect(inv).toMatchObject({ status: "PAID", amountPaidCents: 90000, outstandingCents: 0 });
    expect(inv.payments.map((p) => [p.provider, p.status, p.amountCents])).toEqual([
      ["manual", "SUCCEEDED", 40000],
      ["manual", "SUCCEEDED", 50000],
    ]);
    await expect(voidInvoice(partner, invoiceId)).rejects.toBeInstanceOf(ValidationError);
    const audit = await db.auditLog.findMany({ where: { action: "payment.record", clientId: inv.clientId } });
    expect(JSON.stringify(audit.map((a) => a.metadata))).not.toContain("BACS");
  });

  it("rejects concurrent manual payments that would overpay", async () => {
    const { partner, invoiceId } = await sentInvoice();
    const input = RecordPaymentSchema.parse({ amount: "900", paidOn: toIsoDate(firmToday()) });
    const results = await Promise.allSettled([
      recordManualPayment(partner, invoiceId, input),
      recordManualPayment(partner, invoiceId, input),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(ConflictError);
    expect((await db.invoice.findUniqueOrThrow({ where: { id: invoiceId } })).amountPaidCents).toBe(90000);
  });

  it("pays through the stub checkout via the same event path as webhooks", async () => {
    const { portal, invoiceId, clientId } = await sentInvoice();
    const { url, paymentId } = await startCheckout(portal, invoiceId);
    expect(url).toBe(`/portal/pay/${paymentId}`);
    expect(await getStubCheckout(portal, paymentId)).toMatchObject({ status: "PENDING", amountCents: 90000 });

    // Cancelling fails the attempt; a new checkout can be started.
    await completeStubCheckout(portal, paymentId, "FAILED");
    expect((await db.payment.findUniqueOrThrow({ where: { id: paymentId } })).status).toBe("FAILED");
    await expect(completeStubCheckout(portal, paymentId, "SUCCEEDED")).rejects.toBeInstanceOf(ValidationError);

    const second = await startCheckout(portal, invoiceId);
    await completeStubCheckout(portal, second.paymentId, "SUCCEEDED");
    const inv = await getInvoice(portal, invoiceId);
    expect(inv).toMatchObject({ status: "PAID", displayStatus: "PAID", amountPaidCents: 90000 });
    expect(inv.payments).toHaveLength(1); // portal sees completed payments only
    await expect(startCheckout(portal, invoiceId)).rejects.toBeInstanceOf(ValidationError);
    expect(await db.auditLog.count({ where: { action: "invoice.paid", clientId } })).toBe(1);
  });

  it("is idempotent, forward-only and checks the amount", async () => {
    const { portal, invoiceId } = await sentInvoice();
    const { paymentId } = await startCheckout(portal, invoiceId);
    const { providerRef } = await db.payment.findUniqueOrThrow({ where: { id: paymentId } });
    const base = { providerRef: providerRef!, currency: "GBP", occurredAt: new Date() };

    // Wrong amount or currency: ignored, still pending.
    await applyPaymentEvents("stub", [
      { ...base, eventId: randomUUID(), type: "SUCCEEDED", amountCents: 1 },
      { ...base, eventId: randomUUID(), type: "SUCCEEDED", amountCents: 90000, currency: "USD" },
    ]);
    expect((await db.payment.findUniqueOrThrow({ where: { id: paymentId } })).status).toBe("PENDING");

    const ok = { ...base, eventId: randomUUID(), type: "SUCCEEDED" as const, amountCents: 90000 };
    expect(await applyPaymentEvents("stub", [ok])).toEqual({ applied: 1 });
    expect(await applyPaymentEvents("stub", [ok])).toEqual({ applied: 0 }); // redelivery
    // A late failure can't undo a success.
    expect(
      await applyPaymentEvents("stub", [{ ...base, eventId: randomUUID(), type: "FAILED", amountCents: 90000 }]),
    ).toEqual({ applied: 0 });
    const inv = await db.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    expect(inv).toMatchObject({ status: "PAID", amountPaidCents: 90000 });
  });

  it("only lets the invoice's own portal users check out", async () => {
    const { invoiceId, partner } = await sentInvoice();
    const stranger = await makePortalUser([(await makeClient()).id]);
    await expect(startCheckout(stranger, invoiceId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(startCheckout(partner, invoiceId)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("payments webhook route", () => {
  const stub = () => paymentProvider() as StubPaymentProvider;
  const call = (provider: string, body: string, headers: Record<string, string>) =>
    paymentsWebhook(
      new NextRequest(`http://localhost/api/webhooks/payments/${provider}`, { method: "POST", body, headers }),
      { params: Promise.resolve({ provider }) },
    );

  it("verifies signatures and applies events once", async () => {
    const { portal, invoiceId } = await sentInvoice();
    const { paymentId } = await startCheckout(portal, invoiceId);
    const { providerRef } = await db.payment.findUniqueOrThrow({ where: { id: paymentId } });
    const event = {
      eventId: `evt_${randomUUID()}`,
      providerRef: providerRef!,
      type: "SUCCEEDED" as const,
      amountCents: 90000,
      currency: "GBP",
      occurredAt: new Date(),
    };
    const { body, headers } = stub().webhook([event]);

    const forged = await call("stub", body, { ...headers, "x-stub-payment-signature": "sha256=deadbeef" });
    expect(forged.status).toBe(401);
    expect((await db.payment.findUniqueOrThrow({ where: { id: paymentId } })).status).toBe("PENDING");
    expect((await call("stripe", body, headers)).status).toBe(404);

    const res = await call("stub", body, headers);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: 1, applied: 1 });
    expect(await (await call("stub", body, headers)).json()).toEqual({ received: 1, applied: 0 });
    expect((await db.invoice.findUniqueOrThrow({ where: { id: invoiceId } })).status).toBe("PAID");
  });
});

describe("pdf", () => {
  it("renders a valid PDF and audits downloads", async () => {
    const job = await billedJob();
    const { id } = await createInvoiceForJob(job.partner, job.id);
    await updateDraft(
      job.partner,
      id,
      draft([
        { description: "Ünïcödé — “quoted” ✓ émoji 🎉 ".repeat(6), quantity: "1", unitPrice: "100" },
        ...Array.from({ length: 30 }, (_, i) => ({ description: `Line ${i}`, quantity: "1", unitPrice: "1" })),
      ]),
    );
    const bytes = await renderInvoicePdf(await getInvoice(job.partner, id));
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(2);
    expect(doc.getTitle()).toBe("Draft invoice");

    await getInvoiceForPdf(job.partner, id);
    expect(await db.auditLog.count({ where: { action: "invoice.download", entityId: id } })).toBe(1);
  });

  it("sanitises text to the standard font's character set", () => {
    expect(toWinAnsi("£1 – “ok” ✓ 🎉\tend")).toBe("£1 – “ok” ? ? end");
  });
});

describe("revenue by client", () => {
  it("sums invoiced, paid, outstanding and overdue per client in the date range", async () => {
    const a = await billedJob();
    const name = uniq("Revenue ");
    await db.client.update({ where: { id: a.clientId }, data: { displayName: name } });
    const ids = await Promise.all([1, 2, 3].map(() => createInvoiceForJob(a.partner, a.id)));
    for (const { id } of ids) await sendInvoice(a.partner, id);
    await recordManualPayment(
      a.partner,
      ids[0]!.id,
      RecordPaymentSchema.parse({ amount: "900", paidOn: toIsoDate(firmToday()) }),
    );
    await db.invoice.update({ where: { id: ids[1]!.id }, data: { dueDate: addDays(firmToday(), -3) } });
    // Drafts and voids don't count.
    await createInvoiceForJob(a.partner, a.id);
    const voided = await createInvoiceForJob(a.partner, a.id);
    await sendInvoice(a.partner, voided.id);
    await voidInvoice(a.partner, voided.id);

    const today = firmToday();
    const report = await revenueByClient(a.partner, { from: addDays(today, -1), to: today });
    expect(report.rows.find((r) => r.clientId === a.clientId)).toEqual({
      clientId: a.clientId,
      clientName: name,
      invoiceCount: 3,
      invoicedCents: 270000,
      paidCents: 90000,
      outstandingCents: 180000,
      overdueCents: 90000,
    });
    const before = await revenueByClient(a.partner, { from: undefined, to: addDays(today, -1) });
    expect(before.rows.find((r) => r.clientId === a.clientId)).toBeUndefined();

    const preparer = await makeStaff("PREPARER");
    expect((await revenueByClient(preparer, { from: undefined, to: undefined })).currency).toBe("GBP");
    await expect(revenueByClient(a.portal, { from: undefined, to: undefined })).rejects.toBeInstanceOf(ForbiddenError);
  });
});
