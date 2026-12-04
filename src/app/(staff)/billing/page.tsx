import type { Metadata } from "next";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { InvoiceTable } from "@/features/billing/components/invoice-views";
import { formatMoney, INVOICE_DISPLAY_STATUSES, INVOICE_STATUS_LABEL } from "@/features/billing/money";
import { InvoiceFilterSchema, type InvoiceFilter } from "@/features/billing/schemas";
import { billingSummary, listInvoices } from "@/features/billing/server/service";
import { cn } from "@/lib/utils";
import { requireStaffPage } from "@/server/authz/context";
import { orNotFound } from "@/server/not-found";

export const metadata: Metadata = { title: "Billing" };

function href(status?: string, q?: string) {
  const p = new URLSearchParams();
  if (status) p.set("status", status);
  if (q) p.set("q", q);
  const s = p.toString();
  return s ? `/billing?${s}` : "/billing";
}

export default async function BillingPage({ searchParams }: PageProps<"/billing">) {
  const ctx = await requireStaffPage();
  const parsed = InvoiceFilterSchema.safeParse(await searchParams);
  const filter: Partial<InvoiceFilter> = parsed.success ? parsed.data : {};
  const [summary, invoices] = await Promise.all([
    orNotFound(billingSummary(ctx)),
    orNotFound(listInvoices(ctx, filter)),
  ]);
  const money = (c: number) => formatMoney(c, summary.currency);

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-2xl font-semibold">Billing</h1>
        <Link href="/billing/reports" className={buttonVariants({ variant: "outline" })}>
          Revenue by client
        </Link>
      </div>

      <dl className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-lg border p-4">
          <dt className="text-muted-foreground text-sm">Outstanding</dt>
          <dd className="text-xl font-semibold tabular-nums">{money(summary.outstandingCents)}</dd>
          <dd className="text-muted-foreground text-xs">
            {summary.outstandingCount} unpaid invoice{summary.outstandingCount === 1 ? "" : "s"}
          </dd>
        </div>
        <div className="rounded-lg border p-4">
          <dt className="text-muted-foreground text-sm">Overdue</dt>
          <dd className={cn("text-xl font-semibold tabular-nums", summary.overdueCents > 0 && "text-destructive")}>
            {money(summary.overdueCents)}
          </dd>
          <dd className="text-muted-foreground text-xs">
            {summary.overdueCount} overdue invoice{summary.overdueCount === 1 ? "" : "s"}
          </dd>
        </div>
        <div className="rounded-lg border p-4">
          <dt className="text-muted-foreground text-sm">Drafts</dt>
          <dd className="text-xl font-semibold tabular-nums">{summary.draftCount}</dd>
          <dd className="text-muted-foreground text-xs">Create invoices from a job&apos;s page</dd>
        </div>
      </dl>

      <div className="flex flex-wrap items-end justify-between gap-4">
        <nav aria-label="Invoice status" className="flex flex-wrap rounded-lg border p-0.5 text-sm">
          {[undefined, ...INVOICE_DISPLAY_STATUSES].map((s) => (
            <Link
              key={s ?? "all"}
              href={href(s, filter.q)}
              aria-current={filter.status === s ? "page" : undefined}
              className={cn(
                "rounded-md px-3 py-1",
                filter.status === s ? "bg-primary text-primary-foreground" : "hover:bg-muted",
              )}
            >
              {s ? INVOICE_STATUS_LABEL[s] : "All"}
            </Link>
          ))}
        </nav>
        <form action="/billing" className="flex items-end gap-2" role="search">
          {filter.status && <input type="hidden" name="status" value={filter.status} />}
          <div className="grid gap-1.5">
            <Label htmlFor="invoice-q">Search invoices</Label>
            <Input id="invoice-q" name="q" defaultValue={filter.q} placeholder="Number or client" />
          </div>
          <Button type="submit" variant="outline">
            Search
          </Button>
        </form>
      </div>

      <InvoiceTable
        invoices={invoices}
        hrefFor={(id) => `/billing/invoices/${id}`}
        showClient
        caption="Invoices"
        empty={filter.status || filter.q ? "No invoices match." : "No invoices yet."}
      />
      {invoices.length === 200 && (
        <p className="text-muted-foreground text-sm">Showing the 200 most recent. Filter or search to narrow down.</p>
      )}
    </div>
  );
}
