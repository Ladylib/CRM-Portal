import type { Metadata } from "next";
import Link from "next/link";
import { Section } from "@/components/section";
import { Badge } from "@/components/ui/badge";
import { formatMoney } from "@/features/billing/money";
import { listMyInvoices } from "@/features/billing/server/service";
import { ItemStatus } from "@/features/documents/components/request-list";
import { listOutstandingItems } from "@/features/documents/server/requests";
import { listMyClients, listMyJobs } from "@/features/portal/server/service";
import { CLIENT_STEPS, clientStepIndex } from "@/features/portal/schemas";
import { listMyPendingSignatures } from "@/features/signatures/server/service";
import { formatDate } from "@/lib/dates";
import { requireClientPage } from "@/server/authz/context";

export const metadata: Metadata = { title: "Home" };

export default async function PortalHome() {
  const ctx = await requireClientPage();
  const [clients, jobs, items, signatures, invoices] = await Promise.all([
    listMyClients(ctx),
    listMyJobs(ctx),
    listOutstandingItems(ctx),
    listMyPendingSignatures(ctx),
    listMyInvoices(ctx),
  ]);
  const unpaid = invoices.filter((i) => i.status === "SENT" && i.outstandingCents > 0);
  const todo = items.length + signatures.length + unpaid.length;

  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-semibold">Welcome, {ctx.name}</h1>

      {clients.length === 0 ? (
        <p className="text-muted-foreground">No accounts are linked to your login yet.</p>
      ) : (
        <>
          <Section title={todo ? `To do (${todo})` : "To do"} id="todo-heading">
            {todo === 0 ? (
              <p className="text-muted-foreground text-sm">You&apos;re all caught up.</p>
            ) : (
              <ul className="grid gap-2">
                {unpaid.map((inv) => (
                  <li key={inv.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span>
                      Pay invoice <span className="font-medium">{inv.number}</span>
                      <span className="text-muted-foreground">
                        {" "}
                        · {formatMoney(inv.outstandingCents, inv.currency)}
                        {inv.dueDate ? ` · due ${formatDate(inv.dueDate)}` : ""}
                      </span>
                    </span>
                    <span className="flex items-center gap-2">
                      {inv.displayStatus === "OVERDUE" && <Badge variant="destructive">Overdue</Badge>}
                      <Link
                        href={`/portal/invoices/${inv.id}`}
                        aria-label={`View and pay invoice ${inv.number}`}
                        className="font-medium underline underline-offset-4"
                      >
                        View and pay
                      </Link>
                    </span>
                  </li>
                ))}
                {signatures.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span>
                      Sign <span className="font-medium">{s.document.originalName}</span>
                      <span className="text-muted-foreground"> · {s.engagement.name}</span>
                    </span>
                    <Link
                      href={`/portal/jobs/${s.engagement.id}/sign/${s.id}`}
                      aria-label={`Review and sign ${s.document.originalName}`}
                      className="font-medium underline underline-offset-4"
                    >
                      Review and sign
                    </Link>
                  </li>
                ))}
                {items.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span>
                      Upload <span className="font-medium">{i.label}</span>
                      <span className="text-muted-foreground">
                        {" "}
                        · {i.request.engagement.client.displayName}, {i.request.engagement.name}
                        {i.request.dueDate ? ` · by ${formatDate(i.request.dueDate)}` : ""}
                      </span>
                    </span>
                    <span className="flex items-center gap-2">
                      {i.status === "REJECTED" && <ItemStatus status={i.status} />}
                      <Link
                        href={`/portal/jobs/${i.request.engagement.id}#requests-heading`}
                        className="font-medium underline underline-offset-4"
                      >
                        Upload<span className="sr-only"> {i.label}</span>
                      </Link>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="Your returns" id="jobs-heading">
            {jobs.length === 0 ? (
              <p className="text-muted-foreground text-sm">No returns in progress yet.</p>
            ) : (
              <ul className="grid gap-2">
                {jobs.map((j) => {
                  const step = CLIENT_STEPS[clientStepIndex(j.status)]!;
                  return (
                    <li key={j.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
                      <span className="grid">
                        <Link href={`/portal/jobs/${j.id}`} className="font-medium underline underline-offset-4">
                          {j.name}
                        </Link>
                        <span className="text-muted-foreground text-sm">
                          {clients.find((c) => c.id === j.clientId)?.displayName} · {j.formType.name}
                        </span>
                      </span>
                      <span className="flex items-center gap-2">
                        {j.outstandingItems > 0 && (
                          <Badge variant="outline">
                            {j.outstandingItems} document{j.outstandingItems === 1 ? "" : "s"} needed
                          </Badge>
                        )}
                        <Badge variant={j.status === "FILED" || j.status === "CLOSED" ? "secondary" : "default"}>
                          {step.label}
                        </Badge>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>
        </>
      )}
    </div>
  );
}
