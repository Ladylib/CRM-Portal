import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate } from "@/lib/dates";
import { formatMoney, INVOICE_STATUS_LABEL, type InvoiceDisplayStatus } from "../money";
import { LINE_KIND_LABEL } from "../schemas";

export function InvoiceStatusBadge({ status }: { status: InvoiceDisplayStatus }) {
  const variant =
    status === "OVERDUE" ? "destructive" : status === "SENT" ? "default" : status === "PAID" ? "secondary" : "outline";
  return <Badge variant={variant}>{INVOICE_STATUS_LABEL[status]}</Badge>;
}

export type InvoiceRow = {
  id: string;
  number: string | null;
  displayStatus: InvoiceDisplayStatus;
  currency: string;
  issueDate: Date | null;
  dueDate: Date | null;
  totalCents: number;
  outstandingCents: number;
  client: { displayName: string };
  engagement: { id: string; name: string } | null;
};

export function invoiceLabel(inv: { number: string | null }) {
  return inv.number ?? "Draft";
}

/** Invoice list (staff billing, job page and portal). */
export function InvoiceTable({
  invoices,
  hrefFor,
  showClient = false,
  showJob = true,
  empty,
  caption,
}: {
  invoices: InvoiceRow[];
  hrefFor: (id: string) => string;
  showClient?: boolean;
  showJob?: boolean;
  empty: string;
  caption?: string;
}) {
  if (invoices.length === 0) return <p className="text-muted-foreground text-sm">{empty}</p>;
  return (
    <Table>
      {caption && <caption className="sr-only">{caption}</caption>}
      <TableHeader>
        <TableRow>
          <TableHead>Invoice</TableHead>
          {showClient && <TableHead>Client</TableHead>}
          {showJob && <TableHead>Job</TableHead>}
          <TableHead>Due</TableHead>
          <TableHead>Status</TableHead>
          <TableHead className="text-right">Total</TableHead>
          <TableHead className="text-right">Balance</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {invoices.map((inv) => (
          <TableRow key={inv.id}>
            <TableCell>
              <Link
                href={hrefFor(inv.id)}
                className="font-medium underline underline-offset-4"
                aria-label={inv.number ? `Invoice ${inv.number}` : `Draft invoice for ${inv.client.displayName}`}
              >
                {invoiceLabel(inv)}
              </Link>
              {inv.issueDate && (
                <span className="text-muted-foreground block text-xs">Issued {formatDate(inv.issueDate)}</span>
              )}
            </TableCell>
            {showClient && <TableCell>{inv.client.displayName}</TableCell>}
            {showJob && <TableCell>{inv.engagement?.name ?? "—"}</TableCell>}
            <TableCell>{inv.dueDate ? formatDate(inv.dueDate) : "—"}</TableCell>
            <TableCell>
              <InvoiceStatusBadge status={inv.displayStatus} />
            </TableCell>
            <TableCell className="text-right tabular-nums">{formatMoney(inv.totalCents, inv.currency)}</TableCell>
            <TableCell className="text-right tabular-nums">
              {inv.displayStatus === "VOID" || inv.displayStatus === "DRAFT"
                ? "—"
                : formatMoney(inv.outstandingCents, inv.currency)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export type InvoiceDocumentProps = {
  invoice: {
    number: string | null;
    displayStatus: InvoiceDisplayStatus;
    currency: string;
    issueDate: Date | null;
    dueDate: Date | null;
    subtotalCents: number;
    taxRateBps: number;
    taxCents: number;
    totalCents: number;
    amountPaidCents: number;
    outstandingCents: number;
    notes: string | null;
    taxLabel: string;
    client: { displayName: string };
    engagement: { id: string; name: string } | null;
    lines: {
      id: string;
      kind: keyof typeof LINE_KIND_LABEL;
      description: string;
      quantity: string;
      unitPriceCents: number;
      amountCents: number;
    }[];
    payments: {
      id: string;
      provider: string;
      amountCents: number;
      status: string;
      paidAt: Date | null;
      createdAt: Date;
    }[];
  };
  showPaymentAttempts?: boolean;
};

const PROVIDER_LABEL: Record<string, string> = { manual: "Recorded manually", stub: "Online (test)" };
const PAYMENT_STATUS_LABEL: Record<string, string> = {
  PENDING: "Started",
  SUCCEEDED: "Received",
  FAILED: "Failed or cancelled",
  REFUNDED: "Refunded",
};

/** Read-only invoice: lines, totals, notes and payments. */
export function InvoiceDocument({ invoice: inv, showPaymentAttempts = false }: InvoiceDocumentProps) {
  const money = (c: number) => formatMoney(c, inv.currency);
  const rate = `${(inv.taxRateBps / 100).toFixed(2).replace(/\.?0+$/, "")}%`;
  const payments = showPaymentAttempts ? inv.payments : inv.payments.filter((p) => p.status === "SUCCEEDED");
  return (
    <div className="grid gap-6">
      <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-muted-foreground">Billed to</dt>
          <dd className="font-medium">{inv.client.displayName}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Issued</dt>
          <dd>{inv.issueDate ? formatDate(inv.issueDate) : "Not yet"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Due</dt>
          <dd>{inv.dueDate ? formatDate(inv.dueDate) : "—"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Status</dt>
          <dd>
            <InvoiceStatusBadge status={inv.displayStatus} />
          </dd>
        </div>
      </dl>

      <Table>
        <caption className="sr-only">Invoice lines</caption>
        <TableHeader>
          <TableRow>
            <TableHead>Description</TableHead>
            <TableHead className="text-right">Qty</TableHead>
            <TableHead className="text-right">Unit price</TableHead>
            <TableHead className="text-right">Amount</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {inv.lines.length === 0 && (
            <TableRow>
              <TableCell colSpan={4} className="text-muted-foreground">
                No lines yet.
              </TableCell>
            </TableRow>
          )}
          {inv.lines.map((l) => (
            <TableRow key={l.id}>
              <TableCell className="whitespace-normal">
                {l.description}
                <span className="text-muted-foreground block text-xs">{LINE_KIND_LABEL[l.kind]}</span>
              </TableCell>
              <TableCell className="text-right tabular-nums">{l.quantity}</TableCell>
              <TableCell className="text-right tabular-nums">{money(l.unitPriceCents)}</TableCell>
              <TableCell className="text-right tabular-nums">{money(l.amountCents)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell colSpan={3} className="text-right">
              Subtotal
            </TableCell>
            <TableCell className="text-right tabular-nums">{money(inv.subtotalCents)}</TableCell>
          </TableRow>
          <TableRow>
            <TableCell colSpan={3} className="text-right">
              {inv.taxLabel} ({rate})
            </TableCell>
            <TableCell className="text-right tabular-nums">{money(inv.taxCents)}</TableCell>
          </TableRow>
          <TableRow>
            <TableCell colSpan={3} className="text-right font-semibold">
              Total
            </TableCell>
            <TableCell className="text-right font-semibold tabular-nums">{money(inv.totalCents)}</TableCell>
          </TableRow>
          {inv.amountPaidCents > 0 && (
            <>
              <TableRow>
                <TableCell colSpan={3} className="text-right">
                  Paid
                </TableCell>
                <TableCell className="text-right tabular-nums">{money(inv.amountPaidCents)}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell colSpan={3} className="text-right font-semibold">
                  Balance due
                </TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{money(inv.outstandingCents)}</TableCell>
              </TableRow>
            </>
          )}
        </TableFooter>
      </Table>

      {inv.notes && (
        <div className="grid gap-1">
          <h3 className="text-sm font-medium">Notes</h3>
          <p className="text-sm whitespace-pre-line">{inv.notes}</p>
        </div>
      )}

      {payments.length > 0 && (
        <div className="grid gap-2">
          <h3 className="text-sm font-medium">Payments</h3>
          <ul className="grid gap-1 text-sm">
            {payments.map((p) => (
              <li key={p.id} className="flex flex-wrap justify-between gap-2">
                <span>
                  {formatDate(p.paidAt ?? p.createdAt)} · {PROVIDER_LABEL[p.provider] ?? p.provider}
                  {showPaymentAttempts && (
                    <span className="text-muted-foreground"> · {PAYMENT_STATUS_LABEL[p.status] ?? p.status}</span>
                  )}
                </span>
                <span className="tabular-nums">{money(p.amountCents)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
