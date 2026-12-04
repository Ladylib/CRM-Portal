import type { Metadata } from "next";
import Link from "next/link";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatMoney } from "@/features/billing/money";
import { ReportRangeSchema } from "@/features/billing/schemas";
import { revenueByClient } from "@/features/billing/server/service";
import { formatDate, toIsoDate, utcDate } from "@/lib/dates";
import { requireStaffPage } from "@/server/authz/context";
import { orNotFound } from "@/server/not-found";
import { firmToday } from "@/server/today";

export const metadata: Metadata = { title: "Revenue by client" };

export default async function RevenueReportPage({ searchParams }: PageProps<"/billing/reports">) {
  const ctx = await requireStaffPage();
  const params = await searchParams;
  const today = firmToday();
  // Default: the current calendar year to date.
  const defaults = { from: toIsoDate(utcDate(today.getUTCFullYear(), 1, 1)), to: toIsoDate(today) };
  const raw = {
    from: typeof params.from === "string" ? params.from : defaults.from,
    to: typeof params.to === "string" ? params.to : defaults.to,
  };
  const parsed = ReportRangeSchema.safeParse(raw);
  const range = parsed.success ? parsed.data : ReportRangeSchema.parse(defaults);
  const report = await orNotFound(revenueByClient(ctx, range));
  const money = (c: number) => formatMoney(c, report.currency);
  const period =
    range.from && range.to
      ? `${formatDate(range.from)} to ${formatDate(range.to)}`
      : range.from
        ? `from ${formatDate(range.from)}`
        : range.to
          ? `up to ${formatDate(range.to)}`
          : "all time";

  return (
    <div className="grid gap-6">
      <div className="grid gap-2">
        <Link href="/billing" className="text-sm underline-offset-4 hover:underline">
          ← Billing
        </Link>
        <h1 className="text-2xl font-semibold">Revenue by client</h1>
        <p className="text-muted-foreground text-sm">
          Invoices issued {period}, including tax. Drafts and voided invoices are excluded.
        </p>
      </div>

      <form action="/billing/reports" className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="from">Issued from</Label>
          <Input id="from" name="from" type="date" defaultValue={raw.from} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="to">Issued to</Label>
          <Input id="to" name="to" type="date" defaultValue={raw.to} />
        </div>
        <Button type="submit" variant="outline">
          Update
        </Button>
      </form>
      {!parsed.success && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>
            {parsed.error.issues[0]?.message ?? "Enter valid dates."} Showing this year to date instead.
          </AlertDescription>
        </Alert>
      )}

      {report.rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">No invoices were issued in this period.</p>
      ) : (
        <Table>
          <caption className="sr-only">Revenue by client, {period}</caption>
          <TableHeader>
            <TableRow>
              <TableHead>Client</TableHead>
              <TableHead className="text-right">Invoices</TableHead>
              <TableHead className="text-right">Invoiced</TableHead>
              <TableHead className="text-right">Paid</TableHead>
              <TableHead className="text-right">Outstanding</TableHead>
              <TableHead className="text-right">Of which overdue</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.rows.map((r) => (
              <TableRow key={r.clientId}>
                <TableCell>
                  <Link href={`/clients/${r.clientId}`} className="underline underline-offset-4">
                    {r.clientName}
                  </Link>
                </TableCell>
                <TableCell className="text-right tabular-nums">{r.invoiceCount}</TableCell>
                <TableCell className="text-right tabular-nums">{money(r.invoicedCents)}</TableCell>
                <TableCell className="text-right tabular-nums">{money(r.paidCents)}</TableCell>
                <TableCell className="text-right tabular-nums">{money(r.outstandingCents)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {r.overdueCents > 0 ? <span className="text-destructive">{money(r.overdueCents)}</span> : money(0)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell className="font-semibold">Total</TableCell>
              <TableCell className="text-right tabular-nums">{report.totals.invoiceCount}</TableCell>
              <TableCell className="text-right font-semibold tabular-nums">
                {money(report.totals.invoicedCents)}
              </TableCell>
              <TableCell className="text-right tabular-nums">{money(report.totals.paidCents)}</TableCell>
              <TableCell className="text-right tabular-nums">{money(report.totals.outstandingCents)}</TableCell>
              <TableCell className="text-right tabular-nums">{money(report.totals.overdueCents)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      )}
    </div>
  );
}
