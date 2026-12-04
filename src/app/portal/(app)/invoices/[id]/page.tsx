import type { Metadata } from "next";
import Link from "next/link";
import { Section } from "@/components/section";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { PayInvoiceForm } from "@/features/billing/components/billing-forms";
import { InvoiceDocument } from "@/features/billing/components/invoice-views";
import { formatMoney } from "@/features/billing/money";
import { getInvoice } from "@/features/billing/server/service";
import { requireClientPage } from "@/server/authz/context";
import { orNotFound } from "@/server/not-found";

export const metadata: Metadata = { title: "Invoice" };

export default async function PortalInvoicePage({ params, searchParams }: PageProps<"/portal/invoices/[id]">) {
  const { id } = await params;
  const ctx = await requireClientPage();
  const inv = await orNotFound(getInvoice(ctx, id));
  const payment = (await searchParams).payment;
  const title = `Invoice ${inv.number}`;
  const due = inv.status === "SENT" && inv.outstandingCents > 0;

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid gap-2">
          <Link href="/portal/invoices" className="text-sm underline-offset-4 hover:underline">
            ← Invoices
          </Link>
          <h1 className="text-2xl font-semibold">{title}</h1>
          {inv.engagement && <p className="text-muted-foreground">{inv.engagement.name}</p>}
        </div>
        <a
          href={`/api/invoices/${inv.id}/pdf`}
          className={buttonVariants({ variant: "outline" })}
          aria-label={`Download ${title} as PDF`}
        >
          Download PDF
        </a>
      </div>

      {payment === "success" && inv.status === "PAID" && (
        <Alert role="status">
          <AlertDescription>Thank you. Your payment was received and this invoice is paid.</AlertDescription>
        </Alert>
      )}
      {payment === "cancelled" && due && (
        <Alert role="status">
          <AlertDescription>The payment was cancelled. Nothing was charged.</AlertDescription>
        </Alert>
      )}

      {due && (
        <Section title="Pay this invoice" id="pay-heading">
          <div className="grid gap-3">
            <p className="text-sm">
              Balance due: <span className="font-semibold">{formatMoney(inv.outstandingCents, inv.currency)}</span>
              {inv.displayStatus === "OVERDUE" && <span className="text-destructive font-medium"> (overdue)</span>}
            </p>
            <p className="text-muted-foreground text-sm">
              You&apos;ll be taken to our payment provider&apos;s secure page. Card details are never entered on this
              site.
            </p>
            <PayInvoiceForm invoiceId={inv.id} amountText={formatMoney(inv.outstandingCents, inv.currency)} />
          </div>
        </Section>
      )}

      <Section title="Details" id="invoice-heading">
        <InvoiceDocument invoice={inv} />
      </Section>
    </div>
  );
}
