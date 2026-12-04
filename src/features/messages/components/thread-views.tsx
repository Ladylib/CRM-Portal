import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const timeFmt = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

export type ThreadSummary = {
  id: string;
  subject: string;
  lastMessageAt: Date;
  unread: boolean;
  lastAuthor: string | null;
  messageCount?: number;
};

export function ThreadList({
  threads,
  hrefFor,
  empty = "No conversations yet.",
  context,
}: {
  threads: (ThreadSummary & { job?: { name: string; client?: { displayName: string } } })[];
  hrefFor: (threadId: string) => string;
  empty?: string;
  /** Show the job (and client) each thread belongs to. */
  context?: boolean;
}) {
  if (threads.length === 0) return <p className="text-muted-foreground text-sm">{empty}</p>;
  return (
    <ul className="grid gap-2">
      {threads.map((t) => (
        <li key={t.id} className={cn("rounded-lg border p-2", t.unread && "border-primary")}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Link
              href={hrefFor(t.id)}
              className={cn("underline-offset-4 hover:underline", t.unread && "font-semibold")}
            >
              {t.subject}
              {t.unread && <span className="sr-only"> (unread)</span>}
            </Link>
            {t.unread && <Badge aria-hidden>New</Badge>}
          </div>
          <p className="text-muted-foreground text-xs">
            {context && t.job ? `${t.job.client ? `${t.job.client.displayName} · ` : ""}${t.job.name} · ` : ""}
            {t.lastAuthor ? `Last from ${t.lastAuthor}, ` : ""}
            <time dateTime={t.lastMessageAt.toISOString()}>{timeFmt.format(t.lastMessageAt)}</time>
          </p>
        </li>
      ))}
    </ul>
  );
}

/** Says which side wrote a message, from the reader's point of view. */
function authorNote(viewer: "staff" | "client", authorRole: string) {
  const fromClient = authorRole === "CLIENT";
  if (viewer === "client") return fromClient ? "" : " (your accountant)";
  return fromClient ? " (client)" : "";
}

export function MessageList({
  messages,
  userId,
  viewer,
}: {
  viewer: "staff" | "client";
  messages: { id: string; body: string; createdAt: Date; author: { id: string; name: string; role: string } }[];
  userId: string;
}) {
  return (
    <ol className="grid gap-3" aria-label="Messages">
      {messages.map((m) => {
        const mine = m.author.id === userId;
        return (
          <li
            key={m.id}
            className={cn(
              "grid max-w-[85%] gap-1 rounded-lg border p-3",
              mine ? "bg-muted justify-self-end" : "justify-self-start",
            )}
          >
            <p className="text-muted-foreground text-xs">
              <span className="text-foreground font-medium">{mine ? "You" : m.author.name}</span>
              {mine ? "" : authorNote(viewer, m.author.role)} ·{" "}
              <time dateTime={m.createdAt.toISOString()}>{timeFmt.format(m.createdAt)}</time>
            </p>
            <p className="text-sm break-words whitespace-pre-wrap">{m.body}</p>
          </li>
        );
      })}
    </ol>
  );
}
