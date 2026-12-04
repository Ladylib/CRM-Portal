import type { Metadata } from "next";
import { InvoiceTable } from "@/features/billing/components/invoice-views";
import { listMyInvoices } from "@/features/billing/server/service";
import { requireClientPage } from "@/server/authz/context";

export const metadata: Metadata = { title: "Invoices" };

export default async function PortalInvoicesPage() {
  const ctx = await requireClientPage();
  const invoices = await listMyInvoices(ctx);
  const showClient = ctx.clientIds.length > 1;
  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-semibold">Invoices</h1>
      <div className="bg-background rounded-lg border p-4">
        <InvoiceTable
          invoices={invoices}
          hrefFor={(id) => `/portal/invoices/${id}`}
          showClient={showClient}
          caption="Your invoices"
          empty="You have no invoices yet."
        />
      </div>
    </div>
  );
}
