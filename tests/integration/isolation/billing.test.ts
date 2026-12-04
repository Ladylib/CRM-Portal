/**
 * Billing isolation: a portal user can only ever see sent/paid invoices of their own linked,
 * non-archived clients, and only pay those. Covers the services and the PDF route.
 */
import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { BillingSettingsSchema } from "@/features/billing/schemas";
import { completeStubCheckout, getStubCheckout, startCheckout } from "@/features/billing/server/payments";
import {
  createInvoiceForJob,
  getInvoice,
  listMyInvoices,
  sendInvoice,
  updateBillingSettings,
} from "@/features/billing/server/service";
import type { AuthContext } from "@/server/authz/guards";
import { db } from "@/server/db";
import { NotFoundError, UnauthenticatedError } from "@/server/errors";
import { makeJob, makePortalUser, makeStaff } from "../helpers";

const session = vi.hoisted(() => ({ current: null as AuthContext | null }));
vi.mock("@/server/authz/context", () => ({
  getAuthContext: async () => {
    if (!session.current) throw new UnauthenticatedError();
    return session.current;
  },
}));

const { GET: pdf } = await import("@/app/api/invoices/[id]/pdf/route");

function getPdf(id: string) {
  return pdf(new NextRequest(`http://localhost/api/invoices/${id}/pdf`), { params: Promise.resolve({ id }) });
}

async function setup() {
  const job = await makeJob();
  const partner = await makeStaff("PARTNER");
  await updateBillingSettings(partner, job.id, BillingSettingsSchema.parse({ billingType: "FIXED", fixedFee: "100" }));
  const portal = await makePortalUser([job.clientId]);
  const sent = await createInvoiceForJob(partner, job.id);
  await sendInvoice(partner, sent.id);
  const draft = await createInvoiceForJob(partner, job.id);
  const checkout = await startCheckout(portal, sent.id);
  return { ...job, partner, portal, sent: sent.id, draft: draft.id, paymentId: checkout.paymentId };
}

let a: Awaited<ReturnType<typeof setup>>;
let b: Awaited<ReturnType<typeof setup>>;

beforeAll(async () => {
  a = await setup();
  b = await setup();
});

describe("invoice isolation (services)", () => {
  it("lists only the caller's clients' sent invoices", async () => {
    const mine = (await listMyInvoices(a.portal)).map((i) => i.id);
    expect(mine).toContain(a.sent);
    expect(mine).not.toContain(a.draft);
    expect(mine).not.toContain(b.sent);
  });

  it("returns NotFound for another client's invoice, and for drafts", async () => {
    await expect(getInvoice(a.portal, b.sent)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getInvoice(a.portal, a.draft)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("can't pay or open another client's checkout", async () => {
    await expect(startCheckout(a.portal, b.sent)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getStubCheckout(a.portal, b.paymentId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(completeStubCheckout(a.portal, b.paymentId, "SUCCEEDED")).rejects.toBeInstanceOf(NotFoundError);
    expect((await db.payment.findUniqueOrThrow({ where: { id: b.paymentId } })).status).toBe("PENDING");
  });

  it("hides invoices once the client is archived", async () => {
    const c = await setup();
    await db.client.update({ where: { id: c.clientId }, data: { status: "ARCHIVED" } });
    expect(await listMyInvoices(c.portal)).toEqual([]);
    await expect(getInvoice(c.portal, c.sent)).rejects.toBeInstanceOf(NotFoundError);
    await expect(startCheckout(c.portal, c.sent)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("a user linked to both clients sees both", async () => {
    const both = await makePortalUser([a.clientId, b.clientId]);
    const ids = (await listMyInvoices(both)).map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining([a.sent, b.sent]));
  });
});

describe("invoice PDF route", () => {
  it("requires a session", async () => {
    session.current = null;
    expect((await getPdf(a.sent)).status).toBe(401);
  });

  it("serves the caller's own invoice without caching", async () => {
    session.current = a.portal;
    const res = await getPdf(a.sent);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="INV-\d{4}-\d{4,}\.pdf"/);
    expect(
      Buffer.from(await res.arrayBuffer())
        .subarray(0, 5)
        .toString(),
    ).toBe("%PDF-");
  });

  it("404s for other clients' invoices, drafts and bad IDs alike", async () => {
    session.current = a.portal;
    for (const id of [b.sent, a.draft, "not-a-cuid"]) {
      const res = await getPdf(id);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "Invoice not found." });
    }
  });

  it("lets billing staff (admins, preparers) download drafts", async () => {
    session.current = await makeStaff("ADMIN");
    expect((await getPdf(a.draft)).status).toBe(200);
    session.current = await makeStaff("PREPARER");
    expect((await getPdf(a.draft)).status).toBe(200); // preparers have billing:read
  });
});
