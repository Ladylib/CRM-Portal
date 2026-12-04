import type { Metadata } from "next";
import Link from "next/link";
import { Section } from "@/components/section";
import { StubCheckoutForm } from "@/features/billing/components/billing-forms";
import { formatMoney } from "@/features/billing/money";
import { getStubCheckout } from "@/features/billing/server/payments";
import { requireClientPage } from "@/server/authz/context";
import { orNotFound } from "@/server/not-found";

export const metadata: Metadata = { title: "Test checkout" };

/**
 * Stands in for the payment provider's hosted checkout while PAYMENTS_PROVIDER=stub. With a real
 * provider, clients are sent to the provider's page instead and this route 404s.
 */
export default async function StubCheckoutPage({ params }: PageProps<"/portal/pay/[paymentId]">) {
  const { paymentId } = await params;
  const ctx = await requireClientPage();
  const checkout = await orNotFound(getStubCheckout(ctx, paymentId));
  const amountText = formatMoney(checkout.amountCents, checkout.invoice.currency);
  const back = `/portal/invoices/${checkout.invoice.id}`;

  return (
    <div className="grid max-w-xl gap-6">
      <div className="grid gap-2">
        <Link href={back} className="text-sm underline-offset-4 hover:underline">
          ← Invoice {checkout.invoice.number}
        </Link>
        <h1 className="text-2xl font-semibold">Test checkout</h1>
      </div>
      <Section title={`Pay ${amountText}`} id="checkout-heading">
        <div className="grid gap-4">
          <p className="text-sm">
            Invoice <span className="font-medium">{checkout.invoice.number}</span> for{" "}
            {checkout.invoice.client.displayName}.
          </p>
          <p className="text-muted-foreground rounded-lg border border-dashed p-3 text-sm">
            This is a development stand-in for the payment provider&apos;s checkout. No card details are taken and no
            money moves: confirm to simulate a successful payment, or cancel to simulate an abandoned one.
          </p>
          {checkout.status === "PENDING" ? (
            <StubCheckoutForm paymentId={checkout.id} amountText={amountText} />
          ) : (
            <p className="text-sm">
              This checkout has already been completed.{" "}
              <Link href={back} className="underline underline-offset-4">
                Back to the invoice
              </Link>
            </p>
          )}
        </div>
      </Section>
    </div>
  );
}
