import "server-only";
import { randomUUID } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { recordAudit } from "@/features/audit/server/audit";
import { paymentProvider, type PaymentEvent } from "@/integrations/payments";
import { assertCan, type AuthContext } from "@/server/authz/guards";
import { db } from "@/server/db";
import { NotFoundError, ValidationError } from "@/server/errors";
import { logger } from "@/server/logger";
import { outstandingCents } from "../money";
import { invoiceScope, settlePayment } from "./service";

function assertPortalPayer(ctx: AuthContext) {
  if (ctx.kind !== "client") throw new NotFoundError("Invoice");
  assertCan(ctx, "portal:access");
}

/**
 * Portal: start paying the outstanding balance of a sent invoice. Creates a PENDING payment and
 * a provider checkout; the payment only succeeds when the provider says so.
 */
export async function startCheckout(ctx: AuthContext, invoiceId: string) {
  assertPortalPayer(ctx);
  const inv = await db.invoice.findFirst({
    where: { AND: [{ id: invoiceId }, invoiceScope(ctx)] },
    select: {
      id: true,
      number: true,
      status: true,
      clientId: true,
      currency: true,
      totalCents: true,
      amountPaidCents: true,
    },
  });
  if (!inv) throw new NotFoundError("Invoice");
  const amountCents = outstandingCents(inv);
  if (inv.status !== "SENT" || amountCents <= 0) throw new ValidationError("This invoice has nothing left to pay.");

  const provider = paymentProvider();
  const payment = await db.payment.create({
    data: { invoiceId: inv.id, provider: provider.name, amountCents, status: "PENDING" },
    select: { id: true },
  });
  const checkout = await provider.createCheckout({
    reference: payment.id,
    amountCents,
    currency: inv.currency,
    description: `Invoice ${inv.number}`,
    customerEmail: ctx.email,
    successUrl: `/portal/invoices/${inv.id}`,
    cancelUrl: `/portal/invoices/${inv.id}`,
  });
  await db.$transaction(async (tx) => {
    await tx.payment.update({ where: { id: payment.id }, data: { providerRef: checkout.providerRef } });
    await recordAudit(
      {
        action: "payment.checkout",
        actorId: ctx.userId,
        actorRole: ctx.role,
        entityType: "Payment",
        entityId: payment.id,
        clientId: inv.clientId,
        metadata: { invoiceId: inv.id, amountCents, provider: provider.name },
      },
      { tx },
    );
  });
  return { url: checkout.url, paymentId: payment.id };
}

/** A pending stub checkout the caller may complete (portal stub "hosted page"). */
async function loadStubCheckout(ctx: AuthContext, paymentId: string) {
  assertPortalPayer(ctx);
  const provider = paymentProvider();
  if (provider.name !== "stub") throw new NotFoundError("Payment");
  const payment = await db.payment.findFirst({
    where: { id: paymentId, provider: "stub", invoice: invoiceScope(ctx) },
    select: {
      id: true,
      status: true,
      providerRef: true,
      amountCents: true,
      invoice: { select: { id: true, number: true, currency: true, client: { select: { displayName: true } } } },
    },
  });
  if (!payment || !payment.providerRef) throw new NotFoundError("Payment");
  return { ...payment, providerRef: payment.providerRef };
}

export async function getStubCheckout(ctx: AuthContext, paymentId: string) {
  const p = await loadStubCheckout(ctx, paymentId);
  return { id: p.id, status: p.status, amountCents: p.amountCents, invoice: p.invoice };
}

/**
 * The stub's "hosted page" outcome. Goes through the same event path as provider webhooks, so
 * idempotency, amount checks and auditing are identical.
 */
export async function completeStubCheckout(ctx: AuthContext, paymentId: string, outcome: "SUCCEEDED" | "FAILED") {
  const p = await loadStubCheckout(ctx, paymentId);
  if (p.status !== "PENDING") throw new ValidationError("This payment has already been completed.");
  await applyPaymentEvents(
    "stub",
    [
      {
        eventId: `local_${randomUUID()}`,
        providerRef: p.providerRef,
        type: outcome,
        amountCents: p.amountCents,
        currency: p.invoice.currency,
        occurredAt: new Date(),
      },
    ],
    { actorId: ctx.userId, actorRole: ctx.role },
  );
  return { invoiceId: p.invoice.id };
}

/**
 * Applies provider payment events. Idempotent: each event ID is stored once in WebhookEvent, so
 * redelivered webhooks change nothing. A payment only moves PENDING → SUCCEEDED/FAILED
 * (compare-and-set), and only succeeds if the amount and currency match what we asked for.
 */
export async function applyPaymentEvents(
  provider: string,
  events: PaymentEvent[],
  actor: { actorId?: string; actorRole?: AuthContext["role"] } = {},
) {
  let applied = 0;
  for (const event of events) {
    try {
      await db.$transaction(async (tx) => {
        const delivery = await tx.webhookEvent.create({
          data: {
            provider,
            externalId: event.eventId,
            type: `payment.${event.type.toLowerCase()}`,
            payload: {
              providerRef: event.providerRef,
              type: event.type,
              amountCents: event.amountCents,
              currency: event.currency,
              occurredAt: event.occurredAt.toISOString(),
            },
          },
          select: { id: true },
        });
        const payment = await tx.payment.findFirst({
          where: { provider, providerRef: event.providerRef },
          select: {
            id: true,
            status: true,
            amountCents: true,
            invoiceId: true,
            invoice: { select: { clientId: true, currency: true } },
          },
        });
        if (payment && payment.status === "PENDING") {
          const matches =
            event.type === "FAILED" ||
            (event.amountCents === payment.amountCents && event.currency === payment.invoice.currency);
          if (!matches) {
            logger.warn({ provider, paymentId: payment.id }, "payment event amount/currency mismatch; ignored");
          } else {
            const moved = await tx.payment.updateMany({
              where: { id: payment.id, status: "PENDING" },
              data: { status: event.type, ...(event.type === "SUCCEEDED" ? { paidAt: event.occurredAt } : {}) },
            });
            if (moved.count === 1) {
              applied++;
              await recordAudit(
                {
                  action: `payment.${event.type.toLowerCase()}`,
                  actorId: actor.actorId ?? null,
                  actorRole: actor.actorRole ?? null,
                  entityType: "Payment",
                  entityId: payment.id,
                  clientId: payment.invoice.clientId,
                  metadata: { provider, invoiceId: payment.invoiceId, amountCents: payment.amountCents },
                },
                { tx },
              );
              if (event.type === "SUCCEEDED") {
                await settlePayment(tx, payment.invoiceId, payment.amountCents, event.occurredAt, {
                  actorId: actor.actorId ?? null,
                  actorRole: actor.actorRole ?? null,
                });
              }
            }
          }
        }
        await tx.webhookEvent.update({ where: { id: delivery.id }, data: { processedAt: new Date() } });
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") continue; // redelivery
      throw err;
    }
  }
  return { applied };
}
