/**
 * Payment provider boundary. The app only talks to `PaymentProvider`; Stripe (or another PSP) is
 * added by implementing it and returning it from `paymentProvider()`. Payment outcomes arrive as
 * `PaymentEvent`s through `/api/webhooks/payments/<provider>`, or from the stub's checkout page.
 */
import { env } from "@/server/env";
import { StubPaymentProvider } from "./stub";
import type { PaymentProvider } from "./types";

export * from "./types";

let provider: PaymentProvider | undefined;

export function paymentProvider(): PaymentProvider {
  if (!provider) {
    switch (env().PAYMENTS_PROVIDER) {
      case "stub":
        provider = new StubPaymentProvider(() => env().PAYMENTS_WEBHOOK_SECRET);
        break;
    }
  }
  return provider;
}
