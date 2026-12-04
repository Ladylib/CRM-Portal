import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { PAYMENT_EVENT_TYPES, type CheckoutInput, type PaymentEvent, type PaymentProvider } from "./types";

export const STUB_PAYMENT_SIGNATURE_HEADER = "x-stub-payment-signature";

const WebhookBody = z.object({
  events: z
    .array(
      z.object({
        id: z.string().min(1).max(200),
        paymentRef: z.string().min(1).max(200),
        event: z.enum(PAYMENT_EVENT_TYPES),
        amount: z.number().int().min(0).max(1_000_000_000),
        currency: z.string().length(3),
        occurredAt: z.iso.datetime(),
      }),
    )
    .min(1)
    .max(100),
});

/**
 * Development stand-in for Stripe Checkout. Its "hosted page" is the portal's stub checkout
 * screen (no card fields: you just choose succeed or fail). Webhooks are signed with
 * HMAC-SHA256 like a real provider, so the webhook route is exercised for real.
 */
export class StubPaymentProvider implements PaymentProvider {
  readonly name = "stub";

  constructor(private readonly secret: () => string | undefined) {}

  async createCheckout(input: CheckoutInput) {
    const providerRef = `stub_pay_${randomUUID()}`;
    return { providerRef, url: `/portal/pay/${input.reference}` };
  }

  sign(rawBody: string): string {
    const secret = this.secret();
    if (!secret) throw new Error("PAYMENTS_WEBHOOK_SECRET is not set");
    return `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
  }

  /** Builds a signed webhook delivery (tests and local tooling). */
  webhook(events: PaymentEvent[]): { body: string; headers: Record<string, string> } {
    const body = JSON.stringify({
      events: events.map((e) => ({
        id: e.eventId,
        paymentRef: e.providerRef,
        event: e.type,
        amount: e.amountCents,
        currency: e.currency,
        occurredAt: e.occurredAt.toISOString(),
      })),
    });
    return { body, headers: { "content-type": "application/json", [STUB_PAYMENT_SIGNATURE_HEADER]: this.sign(body) } };
  }

  parseWebhook(rawBody: string, headers: Headers): PaymentEvent[] | null {
    const secret = this.secret();
    const given = headers.get(STUB_PAYMENT_SIGNATURE_HEADER);
    if (!secret || !given) return null;
    const expected = Buffer.from(this.sign(rawBody));
    const actual = Buffer.from(given);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    let json: unknown;
    try {
      json = JSON.parse(rawBody);
    } catch {
      return null;
    }
    const parsed = WebhookBody.safeParse(json);
    if (!parsed.success) return null;
    return parsed.data.events.map((e) => ({
      eventId: e.id,
      providerRef: e.paymentRef,
      type: e.event,
      amountCents: e.amount,
      currency: e.currency,
      occurredAt: new Date(e.occurredAt),
    }));
  }
}
