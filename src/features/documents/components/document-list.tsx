import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatBytes } from "../file-types";
import { deleteDocumentAction, setVisibilityAction } from "../server/actions";

export type DocumentRow = {
  id: string;
  originalName: string;
  sizeBytes: number;
  scanStatus: "PENDING" | "CLEAN" | "INFECTED" | "ERROR";
  createdAt: Date;
  visibleToClient?: boolean;
  category?: { name: string };
  uploadedBy?: { name: string; role: string };
};

const dateFmt = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" });

/**
 * Download goes through /api/files/[id]/url, which checks access, audits and redirects to a
 * 60-second link. A plain <a> (not <Link>) so nothing is prefetched.
 */
export function DownloadLink({ doc }: { doc: Pick<DocumentRow, "id" | "originalName" | "scanStatus"> }) {
  if (doc.scanStatus === "CLEAN") {
    return (
      <a href={`/api/files/${doc.id}/url`} className="font-medium break-all underline underline-offset-4">
        {doc.originalName}
      </a>
    );
  }
  return <span className="break-all">{doc.originalName}</span>;
}

export function ScanBadge({ status }: { status: DocumentRow["scanStatus"] }) {
  if (status === "CLEAN") return null;
  if (status === "PENDING") return <Badge variant="outline">Checking for viruses</Badge>;
  return <Badge variant="destructive">{status === "INFECTED" ? "Failed virus check" : "Couldn't be checked"}</Badge>;
}

export function DocumentList({
  documents,
  staff,
  engagementId = null,
  showCategory = false,
  empty = "No documents yet.",
}: {
  documents: DocumentRow[];
  /** Staff see who uploaded, sharing state and controls. */
  staff?: { canWrite: boolean };
  engagementId?: string | null;
  showCategory?: boolean;
  empty?: string;
}) {
  if (documents.length === 0) return <p className="text-muted-foreground text-sm">{empty}</p>;
  return (
    <ul className="grid gap-2">
      {documents.map((d) => (
        <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2 text-sm">
          <span className="grid gap-0.5">
            <span className="flex flex-wrap items-center gap-2">
              <DownloadLink doc={d} />
              <ScanBadge status={d.scanStatus} />
              {staff && !d.visibleToClient && <Badge variant="secondary">Staff only</Badge>}
            </span>
            <span className="text-muted-foreground text-xs">
              {showCategory && d.category ? `${d.category.name} · ` : ""}
              {formatBytes(d.sizeBytes)} · {dateFmt.format(d.createdAt)}
              {staff && d.uploadedBy
                ? ` · ${d.uploadedBy.role === "CLIENT" ? "from client" : `by ${d.uploadedBy.name}`}`
                : ""}
            </span>
          </span>
          {staff?.canWrite && (
            <span className="flex gap-1">
              <form action={setVisibilityAction.bind(null, engagementId)}>
                <input type="hidden" name="documentId" value={d.id} />
                <input type="hidden" name="visible" value={d.visibleToClient ? "0" : "1"} />
                <Button
                  type="submit"
                  size="sm"
                  variant="ghost"
                  aria-label={`${d.visibleToClient ? "Hide" : "Share"} ${d.originalName} ${d.visibleToClient ? "from" : "with"} the client`}
                >
                  {d.visibleToClient ? "Hide from client" : "Share with client"}
                </Button>
              </form>
              <form action={deleteDocumentAction}>
                <input type="hidden" name="documentId" value={d.id} />
                <Button type="submit" size="sm" variant="ghost" aria-label={`Remove ${d.originalName}`}>
                  Remove
                </Button>
              </form>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
