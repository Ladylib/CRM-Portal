export const PAYMENT_EVENT_TYPES = ["SUCCEEDED", "FAILED"] as const;
export type PaymentEventType = (typeof PAYMENT_EVENT_TYPES)[number];

export type PaymentEvent = {
  /** Provider's unique event ID: the idempotency key (WebhookEvent.externalId). */
  eventId: string;
  /** Provider's checkout/payment ID (Payment.providerRef). */
  providerRef: string;
  type: PaymentEventType;
  /** Amount the provider reports, in minor units. */
  amountCents: number;
  currency: string;
  occurredAt: Date;
};

export type CheckoutInput = {
  /** Our Payment ID, echoed back by the provider. */
  reference: string;
  amountCents: number;
  currency: string;
  description: string;
  customerEmail: string;
  successUrl: string;
  cancelUrl: string;
};

export interface PaymentProvider {
  readonly name: string;
  /**
   * Starts a hosted checkout. Card details are only ever entered on the provider's page, never
   * in this app. The stub's "hosted page" is a portal page that takes no card details at all.
   */
  createCheckout(input: CheckoutInput): Promise<{ providerRef: string; url: string }>;
  /** Verifies the webhook's signature and parses it. Returns null when it isn't authentic. */
  parseWebhook(rawBody: string, headers: Headers): PaymentEvent[] | null;
}
