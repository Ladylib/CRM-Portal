import type { Metadata } from "next";
import Link from "next/link";
import { Section } from "@/components/section";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import {
  DeleteDraftForm,
  DraftEditor,
  RecordPaymentForm,
  SendInvoiceForm,
  VoidInvoiceForm,
} from "@/features/billing/components/billing-forms";
import { InvoiceDocument, InvoiceStatusBadge } from "@/features/billing/components/invoice-views";
import { centsToInput, formatMoney } from "@/features/billing/money";
import { getInvoice } from "@/features/billing/server/service";
import { toIsoDate } from "@/lib/dates";
import { can, requireStaffPage } from "@/server/authz/context";
import { orNotFound } from "@/server/not-found";
import { firmToday } from "@/server/today";

export const metadata: Metadata = { title: "Invoice" };

export default async function InvoicePage({ params, searchParams }: PageProps<"/billing/invoices/[id]">) {
  const { id } = await params;
  const done = (await searchParams).done;
  const ctx = await requireStaffPage();
  const inv = await orNotFound(getInvoice(ctx, id));
  const canWrite = can(ctx, "billing:write");
  const isDraft = inv.status === "DRAFT";
  const title = inv.number ? `Invoice ${inv.number}` : "Draft invoice";

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid gap-2">
          <Link href="/billing" className="text-sm underline-offset-4 hover:underline">
            ← Billing
          </Link>
          <h1 className="text-2xl font-semibold">{title}</h1>
          <p>
            <Link href={`/clients/${inv.clientId}`} className="font-medium underline underline-offset-4">
              {inv.client.displayName}
            </Link>
            {inv.engagement && (
              <>
                {" · "}
                <Link href={`/jobs/${inv.engagement.id}`} className="underline underline-offset-4">
                  {inv.engagement.name}
                </Link>
              </>
            )}
          </p>
          <InvoiceStatusBadge status={inv.displayStatus} />
        </div>
        <a
          href={`/api/invoices/${inv.id}/pdf`}
          className={buttonVariants({ variant: "outline" })}
          aria-label={`Download ${title} as PDF`}
        >
          Download PDF
        </a>
      </div>

      {done === "sent" && inv.status !== "DRAFT" && (
        <Alert role="status">
          <AlertDescription>Sent as {inv.number}. The client&apos;s portal users have been emailed.</AlertDescription>
        </Alert>
      )}
      {done === "voided" && inv.status === "VOID" && (
        <Alert role="status">
          <AlertDescription>Invoice voided. It no longer appears in the client portal.</AlertDescription>
        </Alert>
      )}
      {done === "paid" && inv.status === "PAID" && (
        <Alert role="status">
          <AlertDescription>Payment recorded. The invoice is paid in full.</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="grid content-start gap-6 lg:col-span-2">
          {isDraft && canWrite ? (
            <Section title="Draft" id="draft-heading">
              <DraftEditor
                invoiceId={inv.id}
                currency={inv.currency}
                taxRateBps={inv.taxRateBps}
                taxLabel={inv.taxLabel}
                initialNotes={inv.notes ?? ""}
                initialLines={inv.lines.map((l) => ({
                  kind: l.kind,
                  description: l.description,
                  quantity: l.quantity,
                  unitPrice: centsToInput(l.unitPriceCents),
                }))}
              />
            </Section>
          ) : (
            <Section title="Invoice" id="invoice-heading">
              <InvoiceDocument invoice={inv} showPaymentAttempts />
            </Section>
          )}
        </div>

        {canWrite && (
          <div className="grid content-start gap-6">
            {isDraft && (
              <Section title="Send" id="send-heading">
                <div className="grid gap-4">
                  <p className="text-muted-foreground text-sm">
                    Save your changes first. Sending assigns the invoice number, sets the due date and emails the
                    client&apos;s portal users.
                  </p>
                  <SendInvoiceForm invoiceId={inv.id} totalText={formatMoney(inv.totalCents, inv.currency)} />
                  <DeleteDraftForm invoiceId={inv.id} />
                </div>
              </Section>
            )}
            {inv.status === "SENT" && (
              <Section title="Record a payment" id="payment-heading">
                <RecordPaymentForm
                  invoiceId={inv.id}
                  outstanding={centsToInput(inv.outstandingCents)}
                  today={toIsoDate(firmToday())}
                />
              </Section>
            )}
            {inv.status === "SENT" && inv.amountPaidCents === 0 && (
              <Section title="Withdraw" id="void-heading">
                <div className="grid gap-3">
                  <p className="text-muted-foreground text-sm">
                    Voiding keeps the number for your records and removes the invoice from the portal.
                  </p>
                  <VoidInvoiceForm invoiceId={inv.id} />
                </div>
              </Section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
