import { describe, expect, it } from "vitest";
import { STUB_PAYMENT_SIGNATURE_HEADER, StubPaymentProvider } from "./stub";

const provider = new StubPaymentProvider(() => "x".repeat(40));
const event = {
  eventId: "evt_1",
  providerRef: "stub_pay_1",
  type: "SUCCEEDED" as const,
  amountCents: 12000,
  currency: "GBP",
  occurredAt: new Date("2026-12-05T10:00:00Z"),
};

describe("StubPaymentProvider", () => {
  it("round-trips a signed webhook", () => {
    const { body, headers } = provider.webhook([event]);
    expect(provider.parseWebhook(body, new Headers(headers))).toEqual([event]);
  });

  it("rejects tampered, unsigned or wrongly signed bodies", () => {
    const { body, headers } = provider.webhook([event]);
    expect(provider.parseWebhook(body.replace("12000", "1"), new Headers(headers))).toBeNull();
    expect(provider.parseWebhook(body, new Headers())).toBeNull();
    const other = new StubPaymentProvider(() => "y".repeat(40));
    expect(other.parseWebhook(body, new Headers(headers))).toBeNull();
    expect(
      new StubPaymentProvider(() => undefined).parseWebhook(
        body,
        new Headers({ [STUB_PAYMENT_SIGNATURE_HEADER]: "sha256=00" }),
      ),
    ).toBeNull();
  });

  it("rejects well-signed but malformed payloads", () => {
    const body = JSON.stringify({ events: [{ id: "e", paymentRef: "p", event: "REFUNDED" }] });
    expect(
      provider.parseWebhook(body, new Headers({ [STUB_PAYMENT_SIGNATURE_HEADER]: provider.sign(body) })),
    ).toBeNull();
  });

  it("creates a checkout pointing at the in-app stub page", async () => {
    const res = await provider.createCheckout({
      reference: "pay123",
      amountCents: 100,
      currency: "GBP",
      description: "x",
      customerEmail: "a@b.test",
      successUrl: "/s",
      cancelUrl: "/c",
    });
    expect(res.url).toBe("/portal/pay/pay123");
    expect(res.providerRef).toMatch(/^stub_pay_/);
  });
});
