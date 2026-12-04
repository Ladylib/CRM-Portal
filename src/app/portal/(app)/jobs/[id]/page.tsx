import type { Metadata } from "next";
import Link from "next/link";
import { Section } from "@/components/section";
import { DocumentList } from "@/features/documents/components/document-list";
import { RequestCard } from "@/features/documents/components/request-list";
import { UploadForm } from "@/features/documents/components/upload-form";
import { listJobRequests } from "@/features/documents/server/requests";
import { listDocumentCategories, listJobDocuments } from "@/features/documents/server/service";
import { NewThreadForm } from "@/features/messages/components/message-forms";
import { ThreadList } from "@/features/messages/components/thread-views";
import { listJobThreads } from "@/features/messages/server/service";
import { StatusTracker } from "@/features/portal/components/status-tracker";
import { getMyJob } from "@/features/portal/server/service";
import { SignatureList } from "@/features/signatures/components/signature-list";
import { listJobSignatures } from "@/features/signatures/server/service";
import { formatDate } from "@/lib/dates";
import { requireClientPage } from "@/server/authz/context";
import { orNotFound } from "@/server/not-found";

export const metadata: Metadata = { title: "Your return" };

export default async function PortalJobPage({ params }: PageProps<"/portal/jobs/[id]">) {
  const { id } = await params;
  const ctx = await requireClientPage();
  const job = await orNotFound(getMyJob(ctx, id));
  const [requests, documents, threads, signatures, categories] = await Promise.all([
    listJobRequests(ctx, job.id),
    listJobDocuments(ctx, job.id),
    listJobThreads(ctx, job.id),
    listJobSignatures(ctx, job.id),
    listDocumentCategories(),
  ]);
  const deadline = job.deadlines[0];
  const open = job.status !== "CLOSED";
  // Uploads against request items are listed with their item; the rest here.
  const otherDocuments = documents.filter((d) => !d.requestItemId);

  return (
    <div className="grid gap-6">
      <div className="grid gap-1">
        <Link href="/portal" className="text-sm underline-offset-4 hover:underline">
          ← Home
        </Link>
        <h1 className="text-2xl font-semibold">{job.name}</h1>
        <p className="text-muted-foreground">
          {job.client.displayName} · {job.formType.name}
          {job.preparer ? ` · prepared by ${job.preparer.name}` : ""}
        </p>
      </div>

      <Section title="Progress" id="progress-heading">
        <div className="grid gap-2">
          <StatusTracker status={job.status} />
          {deadline && (
            <p className="text-muted-foreground text-sm">
              {deadline.name}: {formatDate(deadline.dueDate)}
            </p>
          )}
          {job.filedAt && <p className="text-muted-foreground text-sm">Filed on {formatDate(job.filedAt)}.</p>}
        </div>
      </Section>

      {signatures.length > 0 && (
        <Section title="Signatures" id="signatures-heading">
          <SignatureList signatures={signatures} mode="client" userId={ctx.userId} engagementId={job.id} />
        </Section>
      )}

      <Section title="Documents we need" id="requests-heading">
        <div className="grid gap-4">
          {requests.length === 0 ? (
            <p className="text-muted-foreground text-sm">We haven&apos;t asked for any documents yet.</p>
          ) : (
            requests.map((r) => <RequestCard key={r.id} request={r} engagementId={job.id} mode="client" />)
          )}
        </div>
      </Section>

      <Section title="Other documents" id="documents-heading">
        <div className="grid gap-4">
          <DocumentList documents={otherDocuments} showCategory empty="No other documents yet." />
          {open && <UploadForm label="Send us another document" engagementId={job.id} categories={categories} />}
        </div>
      </Section>

      <Section title="Messages" id="messages-heading">
        <div className="grid gap-4">
          <ThreadList
            threads={threads}
            hrefFor={(t) => `/portal/jobs/${job.id}/messages/${t}`}
            empty="No messages yet."
          />
          <details className="bg-background rounded-lg border p-3">
            <summary className="cursor-pointer text-sm font-medium">Send us a message</summary>
            <div className="mt-3">
              <NewThreadForm engagementId={job.id} />
            </div>
          </details>
        </div>
      </Section>
    </div>
  );
}
