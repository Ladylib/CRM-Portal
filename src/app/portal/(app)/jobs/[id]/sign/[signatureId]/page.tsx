import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Section } from "@/components/section";
import { buttonVariants } from "@/components/ui/button";
import { DownloadLink } from "@/features/documents/components/document-list";
import { SignForm } from "@/features/signatures/components/signature-forms";
import { openSigning } from "@/features/signatures/server/service";
import { SIGNATURE_STATUS_LABEL } from "@/features/signatures/status";
import { requireClientPage } from "@/server/authz/context";
import { env } from "@/server/env";
import { orNotFound } from "@/server/not-found";

export const metadata: Metadata = { title: "Review and sign" };

export default async function SignPage({ params }: PageProps<"/portal/jobs/[id]/sign/[signatureId]">) {
  const { id, signatureId } = await params;
  const ctx = await requireClientPage();
  const jobUrl = `/portal/jobs/${id}`;
  const req = await orNotFound(openSigning(ctx, signatureId, `${env().APP_URL}${jobUrl}`));
  if (req.engagementId !== id) notFound();
  // Real providers host the signing ceremony.
  if (req.signingUrl) redirect(req.signingUrl);
  const waiting = req.status === "SENT" || req.status === "VIEWED";

  return (
    <div className="grid max-w-2xl gap-6">
      <div className="grid gap-1">
        <Link href={jobUrl} className="text-sm underline-offset-4 hover:underline">
          ← Back to your return
        </Link>
        <h1 className="text-2xl font-semibold">Review and sign</h1>
      </div>
      <Section title="1. Read the document" id="read-heading">
        <p className="text-sm">
          Open and read <DownloadLink doc={req.document} /> before signing. If anything looks wrong, message us instead
          of signing.
        </p>
      </Section>
      <Section title="2. Sign" id="sign-heading">
        {waiting ? (
          <SignForm signatureRequestId={req.id} signerName={ctx.name} />
        ) : (
          <div className="grid gap-3">
            <p>This request is {SIGNATURE_STATUS_LABEL[req.status].toLowerCase()}.</p>
            <Link href={jobUrl} className={buttonVariants({ variant: "outline" })}>
              Back to your return
            </Link>
          </div>
        )}
      </Section>
    </div>
  );
}
