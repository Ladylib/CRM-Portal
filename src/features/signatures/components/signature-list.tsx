import Link from "next/link";
import type { SignatureStatus } from "@/generated/prisma/enums";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { DownloadLink } from "@/features/documents/components/document-list";
import { SIGNATURE_STATUS_LABEL } from "../status";
import { voidSignatureAction } from "../server/actions";

const timeFmt = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

export type SignatureView = {
  id: string;
  status: SignatureStatus;
  sentAt: Date | null;
  signedAt: Date | null;
  signerUserId: string;
  signer: { name: string };
  createdBy: { name: string };
  document: { id: string; originalName: string; scanStatus: "PENDING" | "CLEAN" | "INFECTED" | "ERROR" };
};

const VARIANT: Record<SignatureStatus, "outline" | "secondary" | "destructive" | "default"> = {
  DRAFT: "outline",
  SENT: "default",
  VIEWED: "default",
  SIGNED: "secondary",
  DECLINED: "destructive",
  EXPIRED: "destructive",
  VOIDED: "outline",
};

export function SignatureList({
  signatures,
  mode,
  userId,
  engagementId,
  canWrite = false,
}: {
  signatures: SignatureView[];
  mode: "staff" | "client";
  userId: string;
  engagementId: string;
  canWrite?: boolean;
}) {
  if (signatures.length === 0) return <p className="text-muted-foreground text-sm">Nothing to sign.</p>;
  return (
    <ul className="grid gap-2">
      {signatures.map((s) => {
        const waiting = s.status === "SENT" || s.status === "VIEWED";
        return (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2 text-sm">
            <span className="grid gap-0.5">
              <span className="flex flex-wrap items-center gap-2">
                <DownloadLink doc={s.document} />
                <Badge variant={VARIANT[s.status]}>{SIGNATURE_STATUS_LABEL[s.status]}</Badge>
              </span>
              <span className="text-muted-foreground text-xs">
                {mode === "staff"
                  ? `Signer: ${s.signer.name}`
                  : s.signerUserId === userId
                    ? "For you to sign"
                    : `For ${s.signer.name}`}
                {s.signedAt
                  ? ` · signed ${timeFmt.format(s.signedAt)}`
                  : s.sentAt
                    ? ` · sent ${timeFmt.format(s.sentAt)}`
                    : ""}
              </span>
            </span>
            {mode === "client" && waiting && s.signerUserId === userId && (
              <Link
                href={`/portal/jobs/${engagementId}/sign/${s.id}`}
                aria-label={`Review and sign ${s.document.originalName}`}
                className={buttonVariants({ size: "sm" })}
              >
                Review and sign
              </Link>
            )}
            {mode === "staff" && waiting && canWrite && (
              <form action={voidSignatureAction}>
                <input type="hidden" name="signatureRequestId" value={s.id} />
                <Button
                  type="submit"
                  size="sm"
                  variant="ghost"
                  aria-label={`Withdraw signature request for ${s.document.originalName}`}
                >
                  Withdraw
                </Button>
              </form>
            )}
          </li>
        );
      })}
    </ul>
  );
}
