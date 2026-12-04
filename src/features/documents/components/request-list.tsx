import type { RequestItemStatus, RequestStatus } from "@/generated/prisma/enums";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/dates";
import { ITEM_STATUS_LABEL, REQUEST_STATUS_LABEL } from "../schemas";
import { cancelRequestAction } from "../server/actions";
import { DownloadLink, ScanBadge, type DocumentRow } from "./document-list";
import { ReviewItemForm } from "./review-item-form";
import { UploadForm } from "./upload-form";

export type RequestView = {
  id: string;
  title: string;
  message: string | null;
  dueDate: Date | null;
  status: RequestStatus;
  sentAt: Date | null;
  createdBy: { name: string };
  items: {
    id: string;
    label: string;
    description: string | null;
    required: boolean;
    status: RequestItemStatus;
    reviewNote: string | null;
    category: { name: string };
    documents: Pick<DocumentRow, "id" | "originalName" | "scanStatus" | "sizeBytes" | "createdAt">[];
  }[];
};

const ITEM_VARIANT: Record<RequestItemStatus, "outline" | "secondary" | "destructive" | "default"> = {
  PENDING: "outline",
  SUBMITTED: "default",
  ACCEPTED: "secondary",
  REJECTED: "destructive",
  NOT_APPLICABLE: "secondary",
};

export function ItemStatus({ status }: { status: RequestItemStatus }) {
  return <Badge variant={ITEM_VARIANT[status]}>{ITEM_STATUS_LABEL[status]}</Badge>;
}

/**
 * One checklist. Clients get an upload control per item still open; staff get review controls.
 */
export function RequestCard({
  request,
  engagementId,
  mode,
  canWrite = false,
}: {
  request: RequestView;
  engagementId: string;
  mode: "staff" | "client";
  canWrite?: boolean;
}) {
  const headingId = `request-${request.id}`;
  const open = request.status === "OPEN";
  const done = request.items.filter((i) => i.status === "ACCEPTED" || i.status === "NOT_APPLICABLE").length;

  return (
    <article aria-labelledby={headingId} className="grid gap-3 rounded-lg border p-3">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-0.5">
          <h3 id={headingId} className="font-medium">
            {request.title}
          </h3>
          <p className="text-muted-foreground text-xs">
            {mode === "staff" ? `Sent by ${request.createdBy.name}` : "From your accountant"}
            {request.sentAt ? ` on ${formatDate(request.sentAt)}` : ""}
            {request.dueDate ? ` · due ${formatDate(request.dueDate)}` : ""} · {done} of {request.items.length} done
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={request.status === "OPEN" ? "outline" : "secondary"}>
            {REQUEST_STATUS_LABEL[request.status]}
          </Badge>
          {mode === "staff" && canWrite && open && (
            <form action={cancelRequestAction.bind(null, engagementId)}>
              <input type="hidden" name="requestId" value={request.id} />
              <Button type="submit" size="sm" variant="ghost" aria-label={`Cancel request ${request.title}`}>
                Cancel request
              </Button>
            </form>
          )}
        </div>
      </header>
      {request.message && <p className="text-sm whitespace-pre-line">{request.message}</p>}

      <ul className="grid gap-2">
        {request.items.map((item) => {
          const uploadable =
            open && (item.status === "PENDING" || item.status === "REJECTED" || item.status === "SUBMITTED");
          return (
            <li key={item.id} className="grid gap-2 rounded-md border p-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="grid">
                  <span className="font-medium">
                    {item.label}
                    {!item.required && <span className="text-muted-foreground font-normal"> (if you have it)</span>}
                  </span>
                  <span className="text-muted-foreground text-xs">{item.category.name}</span>
                </span>
                <ItemStatus status={item.status} />
              </div>
              {item.description && <p className="text-sm">{item.description}</p>}
              {item.status === "REJECTED" && item.reviewNote && (
                <p className="text-destructive text-sm">
                  <span className="font-medium">{mode === "client" ? "Please upload again: " : "Asked again: "}</span>
                  {item.reviewNote}
                </p>
              )}
              {item.documents.length > 0 && (
                <ul className="grid gap-1 text-sm">
                  {item.documents.map((d) => (
                    <li key={d.id} className="flex flex-wrap items-center gap-2">
                      <DownloadLink doc={d} />
                      <ScanBadge status={d.scanStatus} />
                    </li>
                  ))}
                </ul>
              )}
              {mode === "client" && uploadable && (
                <UploadForm
                  label={`Upload ${item.label}`}
                  requestItemId={item.id}
                  submitLabel={item.documents.length ? "Upload another" : "Upload"}
                />
              )}
              {mode === "staff" && canWrite && open && (
                <ReviewItemForm
                  engagementId={engagementId}
                  itemId={item.id}
                  itemLabel={item.label}
                  hasUpload={item.documents.some((d) => d.scanStatus === "CLEAN")}
                />
              )}
            </li>
          );
        })}
      </ul>
    </article>
  );
}
