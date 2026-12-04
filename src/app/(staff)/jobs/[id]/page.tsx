import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Section } from "@/components/section";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { BillingSettingsForm } from "@/features/billing/components/billing-forms";
import { InvoiceTable } from "@/features/billing/components/invoice-views";
import { centsToInput, formatMoney } from "@/features/billing/money";
import { createInvoiceAction } from "@/features/billing/server/actions";
import { getJobBilling, listJobInvoices } from "@/features/billing/server/service";
import { env } from "@/server/env";
import { AddDeadlineForm, ExtensionForm } from "@/features/deadlines/components/deadline-forms";
import { DueDate } from "@/features/deadlines/components/due-date";
import { DEADLINE_KIND_LABEL, DEADLINE_STATUS_LABEL, EXTENSION_STATUS_LABEL } from "@/features/deadlines/schemas";
import { setDeadlineStatusAction } from "@/features/deadlines/server/actions";
import { DocumentList } from "@/features/documents/components/document-list";
import { RequestBuilder } from "@/features/documents/components/request-builder";
import { RequestCard } from "@/features/documents/components/request-list";
import { UploadForm } from "@/features/documents/components/upload-form";
import { listJobRequests } from "@/features/documents/server/requests";
import { listDocumentCategories, listJobDocuments } from "@/features/documents/server/service";
import { NewThreadForm } from "@/features/messages/components/message-forms";
import { ThreadList } from "@/features/messages/components/thread-views";
import { listJobThreads } from "@/features/messages/server/service";
import { RequestSignatureForm } from "@/features/signatures/components/signature-forms";
import { SignatureList } from "@/features/signatures/components/signature-list";
import { listJobSignatures, listSigners } from "@/features/signatures/server/service";
import { StatusActions } from "@/features/engagements/components/status-actions";
import { StatusBadge } from "@/features/engagements/components/status-badge";
import { getEngagement } from "@/features/engagements/server/service";
import { ENGAGEMENT_STATUSES, STATUS_LABEL, statusIndex } from "@/features/engagements/workflow";
import { formatDate } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { can, requireStaffPage } from "@/server/authz/context";
import { orNotFound } from "@/server/not-found";
import { firmToday } from "@/server/today";

export const metadata: Metadata = { title: "Job" };

const timeFmt = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-muted-foreground text-sm">{label}</dt>
      <dd>{children || "—"}</dd>
    </div>
  );
}

export default async function JobPage({ params }: PageProps<"/jobs/[id]">) {
  const { id } = await params;
  const ctx = await requireStaffPage();
  const e = await orNotFound(getEngagement(ctx, id));
  const today = firmToday();
  const canWrite = can(ctx, "engagement:write");
  const current = statusIndex(e.status);
  const closed = e.status === "CLOSED";
  // Documents, requests, messages and signatures need sensitive-data access (not admins).
  const portal = can(ctx, "client:readSensitive")
    ? await Promise.all([
        listJobRequests(ctx, e.id),
        listJobDocuments(ctx, e.id),
        listJobThreads(ctx, e.id),
        listJobSignatures(ctx, e.id),
        canWrite ? listSigners(ctx, e.id) : Promise.resolve([]),
        listDocumentCategories(),
      ]).then(([requests, documents, threads, signatures, signers, categories]) => ({
        requests,
        documents,
        threads,
        signatures,
        signers,
        categories,
      }))
    : null;
  const billing = can(ctx, "billing:read")
    ? await Promise.all([getJobBilling(ctx, e.id), listJobInvoices(ctx, e.id)]).then(([settings, invoices]) => ({
        settings,
        invoices,
      }))
    : null;
  const canBill = can(ctx, "billing:write");
  const currency = env().BILLING_CURRENCY;

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid gap-2">
          <Link href="/jobs" className="text-sm underline-offset-4 hover:underline">
            ← Jobs
          </Link>
          <h1 className="text-2xl font-semibold">{e.name}</h1>
          <p>
            <Link href={`/clients/${e.client.id}`} className="font-medium underline underline-offset-4">
              {e.client.displayName}
            </Link>{" "}
            <span className="text-muted-foreground">· {e.formType.name}</span>
          </p>
          <StatusBadge status={e.status} />
        </div>
        {canWrite && (
          <Link href={`/jobs/${e.id}/edit`} className={buttonVariants({ variant: "outline" })}>
            Edit
          </Link>
        )}
      </div>

      <nav aria-label="Job progress">
        <ol className="flex flex-wrap gap-1 text-sm">
          {ENGAGEMENT_STATUSES.map((s, i) => (
            <li
              key={s}
              aria-current={i === current ? "step" : undefined}
              className={cn(
                "rounded-full border px-3 py-1",
                i < current && "bg-muted text-muted-foreground border-transparent",
                i === current && "border-primary bg-primary text-primary-foreground font-medium",
              )}
            >
              {i < current && <span className="sr-only">Done: </span>}
              {STATUS_LABEL[s]}
            </li>
          ))}
        </ol>
      </nav>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="grid content-start gap-6 lg:col-span-2">
          <Section title="Deadlines" id="deadlines-heading">
            <div className="grid gap-4">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Deadline</TableHead>
                    <TableHead>Due</TableHead>
                    <TableHead>Status</TableHead>
                    {canWrite && <TableHead className="sr-only sm:not-sr-only">Actions</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {e.deadlines.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={4} className="text-muted-foreground">
                        No deadlines for this job.
                      </TableCell>
                    </TableRow>
                  )}
                  {e.deadlines.map((d) => {
                    const ext = d.extensions.findLast((x) => x.status !== "REJECTED") ?? d.extensions.at(-1) ?? null;
                    const extended = d.dueDate.getTime() !== d.originalDueDate.getTime();
                    return (
                      <TableRow key={d.id} className="align-top">
                        <TableCell>
                          <span className="grid">
                            <span className="font-medium">{d.name}</span>
                            <span className="text-muted-foreground text-xs">
                              {DEADLINE_KIND_LABEL[d.kind]}
                              {d.isManual ? " · added manually" : ""}
                            </span>
                          </span>
                        </TableCell>
                        <TableCell>
                          <span className="grid">
                            <DueDate date={d.dueDate} today={today} done={d.status !== "OPEN"} />
                            {extended && (
                              <span className="text-muted-foreground text-xs">
                                Extended from {formatDate(d.originalDueDate)}
                              </span>
                            )}
                          </span>
                        </TableCell>
                        <TableCell>
                          <span className="grid justify-items-start gap-1">
                            <Badge variant={d.overdue ? "destructive" : d.status === "OPEN" ? "outline" : "secondary"}>
                              {d.overdue ? "Overdue" : DEADLINE_STATUS_LABEL[d.status]}
                            </Badge>
                            {ext && (
                              <span className="text-muted-foreground text-xs">
                                Extension: {EXTENSION_STATUS_LABEL[ext.status]}
                              </span>
                            )}
                          </span>
                        </TableCell>
                        {canWrite && (
                          <TableCell>
                            <div className="grid justify-items-start gap-2">
                              <form action={setDeadlineStatusAction.bind(null, e.id)} className="flex flex-wrap gap-1">
                                <input type="hidden" name="deadlineId" value={d.id} />
                                {d.status === "OPEN" ? (
                                  <>
                                    <Button
                                      type="submit"
                                      name="status"
                                      value="COMPLETED"
                                      size="sm"
                                      variant="outline"
                                      aria-label={`Mark ${d.name} complete`}
                                    >
                                      Complete
                                    </Button>
                                    <Button
                                      type="submit"
                                      name="status"
                                      value="WAIVED"
                                      size="sm"
                                      variant="ghost"
                                      aria-label={`Waive ${d.name}`}
                                    >
                                      Waive
                                    </Button>
                                  </>
                                ) : (
                                  <Button
                                    type="submit"
                                    name="status"
                                    value="OPEN"
                                    size="sm"
                                    variant="ghost"
                                    aria-label={`Reopen ${d.name}`}
                                  >
                                    Reopen
                                  </Button>
                                )}
                              </form>
                              {d.status === "OPEN" && (
                                <details className="w-full min-w-64">
                                  <summary className="cursor-pointer text-sm underline-offset-4 hover:underline">
                                    {ext ? "Extension" : "Add extension"}
                                    <span className="sr-only"> for {d.name}</span>
                                  </summary>
                                  <div className="mt-2">
                                    <ExtensionForm
                                      engagementId={e.id}
                                      deadlineId={d.id}
                                      deadlineName={d.name}
                                      extension={ext}
                                      suggestedDate={d.suggestedExtensionDate}
                                    />
                                  </div>
                                </details>
                              )}
                            </div>
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              {canWrite && !closed && (
                <details className="rounded-lg border p-3">
                  <summary className="cursor-pointer text-sm font-medium">Add a deadline</summary>
                  <div className="mt-3">
                    <AddDeadlineForm engagementId={e.id} />
                  </div>
                </details>
              )}
            </div>
          </Section>

          {portal && (
            <>
              <Section title="Document requests" id="requests-heading">
                <div className="grid gap-4">
                  {portal.requests.length === 0 && (
                    <p className="text-muted-foreground text-sm">No documents have been requested yet.</p>
                  )}
                  {portal.requests.map((r) => (
                    <RequestCard key={r.id} request={r} engagementId={e.id} mode="staff" canWrite={canWrite} />
                  ))}
                  {canWrite && !closed && (
                    <details className="rounded-lg border p-3">
                      <summary className="cursor-pointer text-sm font-medium">
                        Request documents from the client
                      </summary>
                      <div className="mt-3">
                        <RequestBuilder engagementId={e.id} categories={portal.categories} />
                      </div>
                    </details>
                  )}
                </div>
              </Section>

              <Section title="Documents" id="documents-heading">
                <div className="grid gap-4">
                  <DocumentList
                    documents={portal.documents}
                    staff={{ canWrite }}
                    engagementId={e.id}
                    showCategory
                    empty="No documents on this job yet."
                  />
                  {canWrite && !closed && (
                    <UploadForm
                      label="Add a document"
                      engagementId={e.id}
                      categories={portal.categories}
                      showVisibility
                    />
                  )}
                </div>
              </Section>
            </>
          )}

          <Section title="History" id="history-heading">
            <ol className="grid gap-3">
              {e.statusChanges.map((c) => (
                <li key={c.id} className="grid gap-0.5 border-l-2 pl-3">
                  <span className="text-sm">
                    {c.fromStatus ? `${STATUS_LABEL[c.fromStatus]} → ` : "Created as "}
                    <span className="font-medium">{STATUS_LABEL[c.toStatus]}</span> by {c.changedBy.name}
                  </span>
                  {c.comment && <span className="text-muted-foreground text-sm">“{c.comment}”</span>}
                  <time dateTime={c.changedAt.toISOString()} className="text-muted-foreground text-xs">
                    {timeFmt.format(c.changedAt)}
                  </time>
                </li>
              ))}
            </ol>
          </Section>
        </div>

        <div className="grid content-start gap-6">
          {canWrite && (
            <Section title="Status" id="status-heading">
              <StatusActions
                engagementId={e.id}
                status={e.status}
                preparedById={e.preparedById}
                reviewedById={e.reviewedById}
                userId={ctx.userId}
                canSignoff={can(ctx, "engagement:signoff")}
              />
            </Section>
          )}

          {portal && (
            <Section title="Messages" id="messages-heading">
              <div className="grid gap-4">
                <ThreadList
                  threads={portal.threads}
                  hrefFor={(t) => `/jobs/${e.id}/messages/${t}`}
                  empty="No messages with the client yet."
                />
                {canWrite && (
                  <details className="rounded-lg border p-3">
                    <summary className="cursor-pointer text-sm font-medium">Message the client</summary>
                    <div className="mt-3">
                      <NewThreadForm engagementId={e.id} />
                    </div>
                  </details>
                )}
              </div>
            </Section>
          )}

          {portal && (
            <Section title="Signatures" id="signatures-heading">
              <div className="grid gap-4">
                <SignatureList
                  signatures={portal.signatures}
                  mode="staff"
                  userId={ctx.userId}
                  engagementId={e.id}
                  canWrite={canWrite}
                />
                {canWrite && !closed && (
                  <details className="rounded-lg border p-3">
                    <summary className="cursor-pointer text-sm font-medium">Request a signature</summary>
                    <div className="mt-3">
                      <RequestSignatureForm
                        engagementId={e.id}
                        documents={portal.documents.filter((d) => d.scanStatus === "CLEAN")}
                        signers={portal.signers}
                      />
                    </div>
                  </details>
                )}
              </div>
            </Section>
          )}

          {billing && (
            <Section
              title="Billing"
              id="billing-heading"
              action={
                canBill && (
                  <form action={createInvoiceAction}>
                    <input type="hidden" name="engagementId" value={e.id} />
                    <Button type="submit" size="sm">
                      Create invoice
                    </Button>
                  </form>
                )
              }
            >
              <div className="grid gap-4">
                <p className="text-sm">
                  {billing.settings.billingType === "FIXED"
                    ? billing.settings.fixedFeeCents !== null
                      ? `Fixed fee of ${formatMoney(billing.settings.fixedFeeCents, currency)}`
                      : "Fixed fee (not set)"
                    : billing.settings.hourlyRateCents !== null
                      ? `Hourly at ${formatMoney(billing.settings.hourlyRateCents, currency)} an hour`
                      : "Hourly (rate not set)"}
                  <span className="text-muted-foreground"> · excl. tax</span>
                </p>
                <InvoiceTable
                  invoices={billing.invoices}
                  hrefFor={(id) => `/billing/invoices/${id}`}
                  showJob={false}
                  caption="Invoices for this job"
                  empty="No invoices for this job yet."
                />
                {canBill && (
                  <details className="rounded-lg border p-3">
                    <summary className="cursor-pointer text-sm font-medium">Change billing</summary>
                    <div className="mt-3">
                      <BillingSettingsForm
                        engagementId={e.id}
                        billingType={billing.settings.billingType}
                        fixedFee={
                          billing.settings.fixedFeeCents !== null ? centsToInput(billing.settings.fixedFeeCents) : ""
                        }
                        hourlyRate={
                          billing.settings.hourlyRateCents !== null
                            ? centsToInput(billing.settings.hourlyRateCents)
                            : ""
                        }
                      />
                    </div>
                  </details>
                )}
              </div>
            </Section>
          )}

          <Section title="Details" id="details-heading">
            <dl className="grid gap-4">
              <Detail label="Period">
                {formatDate(e.periodStart)} – {formatDate(e.periodEnd)}
              </Detail>
              <Detail label="Preparer">{e.preparer?.name}</Detail>
              <Detail label="Reviewer">{e.reviewer?.name}</Detail>
              <Detail label="Partner">{e.partner?.name}</Detail>
              <Detail label="Prepared">
                {e.preparedBy && e.preparedAt
                  ? `Signed off by ${e.preparedBy.name}, ${timeFmt.format(e.preparedAt)}`
                  : null}
              </Detail>
              <Detail label="Reviewed">
                {e.reviewedBy && e.reviewedAt
                  ? `Approved by ${e.reviewedBy.name}, ${timeFmt.format(e.reviewedAt)}`
                  : null}
              </Detail>
              {e.filedAt && (
                <Detail label="Filed">
                  {timeFmt.format(e.filedAt)}
                  {e.filingReference ? ` · Ref ${e.filingReference}` : ""}
                </Detail>
              )}
            </dl>
          </Section>
        </div>
      </div>
    </div>
  );
}
