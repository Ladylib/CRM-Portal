import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Section } from "@/components/section";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { listClientActivity } from "@/features/activity/server/service";
import { DueDate } from "@/features/deadlines/components/due-date";
import { DocumentList } from "@/features/documents/components/document-list";
import { UploadForm } from "@/features/documents/components/upload-form";
import { groupDocuments, listClientDocuments, listDocumentCategories } from "@/features/documents/server/service";
import { PortalAccess } from "@/features/portal/components/portal-access";
import { listPortalAccess } from "@/features/portal/server/users";
import { StatusBadge } from "@/features/engagements/components/status-badge";
import { listClientEngagements } from "@/features/engagements/server/service";
import { TaxIdReveal } from "@/features/clients/components/tax-id-reveal";
import { CLIENT_STATUS_LABEL, CLIENT_TYPE_LABEL } from "@/features/clients/schemas";
import { setArchivedAction } from "@/features/clients/server/actions";
import { getClientFormOptions, getClientProfile } from "@/features/clients/server/service";
import { NoteForm } from "@/features/notes/components/note-form";
import { NoteItem } from "@/features/notes/components/note-item";
import { listNotes } from "@/features/notes/server/service";
import { AddRelationshipForm } from "@/features/relationships/components/add-relationship-form";
import { removeRelationshipAction } from "@/features/relationships/server/actions";
import { listRelationshipCandidates, listRelationships } from "@/features/relationships/server/service";
import { TagEditor } from "@/features/tags/components/tag-editor";
import { can, requireStaffPage } from "@/server/authz/context";
import { orNotFound } from "@/server/not-found";
import { firmToday } from "@/server/today";

export const metadata: Metadata = { title: "Client" };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dateFmt = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
const timeFmt = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-muted-foreground text-sm">{label}</dt>
      <dd>{children || "—"}</dd>
    </div>
  );
}

export default async function ClientPage({ params }: PageProps<"/clients/[id]">) {
  const { id } = await params;
  const ctx = await requireStaffPage();
  const client = await orNotFound(getClientProfile(ctx, id));
  const canWrite = can(ctx, "client:write");

  const canSeeDocuments = can(ctx, "client:readSensitive");
  const managesPortal = can(ctx, "client:write") || can(ctx, "users:manage");
  const [relationships, activity, notes, candidates, options, jobs, documents, categories, portalPeople] =
    await Promise.all([
      listRelationships(ctx, client.id),
      listClientActivity(ctx, client.id, 30),
      canWrite ? listNotes(ctx, client.id) : Promise.resolve(null),
      canWrite ? listRelationshipCandidates(ctx, client.id) : Promise.resolve([]),
      getClientFormOptions(ctx),
      listClientEngagements(ctx, client.id),
      canSeeDocuments ? listClientDocuments(ctx, client.id) : Promise.resolve(null),
      canSeeDocuments && canWrite ? listDocumentCategories() : Promise.resolve([]),
      managesPortal ? listPortalAccess(ctx, client.id) : Promise.resolve(null),
    ]);
  const today = firmToday();

  const fye =
    client.fiscalYearEndMonth && client.fiscalYearEndDay
      ? `${client.fiscalYearEndDay} ${MONTHS[client.fiscalYearEndMonth - 1]}`
      : "Jurisdiction tax year";
  const address = [
    client.addressLine1,
    client.addressLine2,
    client.city,
    client.region,
    client.postalCode,
    client.country,
  ]
    .filter(Boolean)
    .join(", ");
  const archived = client.status === "ARCHIVED";

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid gap-2">
          <Link href="/clients" className="text-sm underline-offset-4 hover:underline">
            ← Clients
          </Link>
          <h1 className="text-2xl font-semibold">{client.displayName}</h1>
          <div className="flex gap-2">
            <Badge variant="outline">{CLIENT_TYPE_LABEL[client.type]}</Badge>
            <Badge variant={archived ? "secondary" : "default"}>{CLIENT_STATUS_LABEL[client.status]}</Badge>
          </div>
        </div>
        <div className="flex gap-2">
          {can(ctx, "client:writeContact") && (
            <Link href={`/clients/${client.id}/edit`} className={buttonVariants({ variant: "outline" })}>
              {canWrite ? "Edit" : "Edit contact details"}
            </Link>
          )}
          {canWrite && (
            <form action={setArchivedAction}>
              <input type="hidden" name="clientId" value={client.id} />
              <input type="hidden" name="archived" value={String(!archived)} />
              <Button type="submit" variant="outline">
                {archived ? "Restore" : "Archive"}
              </Button>
            </form>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="grid content-start gap-6 lg:col-span-2">
          <Section title="Details" id="details-heading">
            <dl className="grid gap-4 sm:grid-cols-2">
              {client.type === "INDIVIDUAL" ? (
                <>
                  <Detail label="Name">{[client.firstName, client.lastName].filter(Boolean).join(" ")}</Detail>
                  <Detail label="Date of birth">{client.dateOfBirth && dateFmt.format(client.dateOfBirth)}</Detail>
                </>
              ) : (
                <>
                  <Detail label="Legal name">{client.legalName}</Detail>
                  <Detail label={client.type === "COMPANY" ? "Company number" : "Registration number"}>
                    {client.registrationNumber}
                  </Detail>
                </>
              )}
              <Detail label={client.jurisdiction.taxIdLabel}>
                {client.hasTaxId && client.taxIdLast4 ? (
                  <TaxIdReveal
                    clientId={client.id}
                    last4={client.taxIdLast4}
                    canReveal={can(ctx, "client:readSensitive")}
                  />
                ) : null}
              </Detail>
              <Detail label="Jurisdiction">{client.jurisdiction.name}</Detail>
              <Detail label="Fiscal year end">{fye}</Detail>
              <Detail label="Client manager">{client.manager?.name}</Detail>
              <Detail label="Email">{client.email && <a href={`mailto:${client.email}`}>{client.email}</a>}</Detail>
              <Detail label="Phone">{client.phone}</Detail>
              <div className="sm:col-span-2">
                <Detail label="Address">{address}</Detail>
              </div>
            </dl>
          </Section>

          <Section
            title="Jobs"
            id="jobs-heading"
            action={
              can(ctx, "engagement:write") && !archived ? (
                <Link
                  href={`/jobs/new?clientId=${client.id}`}
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  New job
                </Link>
              ) : undefined
            }
          >
            {jobs.length === 0 ? (
              <p className="text-muted-foreground text-sm">No jobs yet.</p>
            ) : (
              <ul className="grid gap-3">
                {jobs.map((j) => (
                  <li key={j.id} className="flex flex-wrap items-center justify-between gap-2">
                    <Link href={`/jobs/${j.id}`} className="font-medium underline underline-offset-4">
                      {j.name}
                    </Link>
                    <span className="flex flex-wrap items-center gap-3 text-sm">
                      {j.nextDeadline && <DueDate date={j.nextDeadline.dueDate} today={today} />}
                      <StatusBadge status={j.status} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="Relationships" id="relationships-heading">
            <div className="grid gap-4">
              {relationships.length === 0 ? (
                <p className="text-muted-foreground text-sm">No relationships recorded.</p>
              ) : (
                <ul className="grid gap-2">
                  {relationships.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {r.label}{" "}
                        <Link href={`/clients/${r.other.id}`} className="font-medium underline underline-offset-4">
                          {r.other.displayName}
                        </Link>
                        {r.notes && <span className="text-muted-foreground text-sm"> — {r.notes}</span>}
                      </span>
                      {canWrite && (
                        <form action={removeRelationshipAction}>
                          <input type="hidden" name="relationshipId" value={r.id} />
                          <input type="hidden" name="clientId" value={client.id} />
                          <Button
                            type="submit"
                            size="sm"
                            variant="ghost"
                            aria-label={`Remove relationship with ${r.other.displayName}`}
                          >
                            Remove
                          </Button>
                        </form>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {canWrite && (
                <details className="rounded-lg border p-3">
                  <summary className="cursor-pointer text-sm font-medium">Add a relationship</summary>
                  <div className="mt-3">
                    <AddRelationshipForm clientId={client.id} clientName={client.displayName} candidates={candidates} />
                  </div>
                </details>
              )}
            </div>
          </Section>

          {documents && (
            <Section title="Documents" id="documents-heading">
              <div className="grid gap-4">
                {documents.length === 0 && <p className="text-muted-foreground text-sm">No documents yet.</p>}
                {groupDocuments(documents).map((year) => (
                  <section
                    key={year.taxYear ?? "general"}
                    aria-labelledby={`docs-${year.taxYear ?? "general"}`}
                    className="grid gap-2"
                  >
                    <h3 id={`docs-${year.taxYear ?? "general"}`} className="font-medium">
                      {year.taxYear ? `Tax year ending ${year.taxYear}` : "General"}
                    </h3>
                    {year.categories.map((cat) => (
                      <div key={cat.name} className="grid gap-1">
                        <h4 className="text-muted-foreground text-sm">{cat.name}</h4>
                        <DocumentList documents={cat.documents} staff={{ canWrite }} />
                      </div>
                    ))}
                  </section>
                ))}
                {canWrite && !archived && (
                  <UploadForm
                    label="Add a general document"
                    clientId={client.id}
                    categories={categories}
                    showVisibility
                  />
                )}
              </div>
            </Section>
          )}

          {notes && (
            <Section title="Notes" id="notes-heading">
              <div className="grid gap-4">
                <NoteForm clientId={client.id} />
                {notes.length === 0 ? (
                  <p className="text-muted-foreground text-sm">No notes yet.</p>
                ) : (
                  notes.map((n) => <NoteItem key={n.id} note={n} clientId={client.id} />)
                )}
              </div>
            </Section>
          )}
        </div>

        <div className="grid content-start gap-6">
          {portalPeople && (
            <Section title="Portal access" id="portal-heading">
              <PortalAccess clientId={client.id} people={portalPeople} canInvite={!archived} />
            </Section>
          )}

          <Section title="Tags" id="tags-heading">
            <TagEditor clientId={client.id} tags={client.tags} suggestions={options.tags} canEdit={canWrite} />
          </Section>

          <Section title="Activity" id="activity-heading">
            {activity.length === 0 ? (
              <p className="text-muted-foreground text-sm">No activity yet.</p>
            ) : (
              <ol className="grid gap-3">
                {activity.map((a) => (
                  <li key={a.id} className="grid gap-0.5 border-l-2 pl-3">
                    <span className="text-sm">{a.summary}</span>
                    <time dateTime={a.occurredAt.toISOString()} className="text-muted-foreground text-xs">
                      {timeFmt.format(a.occurredAt)}
                    </time>
                  </li>
                ))}
              </ol>
            )}
          </Section>
        </div>
      </div>
    </div>
  );
}
