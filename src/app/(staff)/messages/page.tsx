import type { Metadata } from "next";
import Link from "next/link";
import { ThreadList } from "@/features/messages/components/thread-views";
import { listInbox } from "@/features/messages/server/service";
import { cn } from "@/lib/utils";
import { requireStaffPage } from "@/server/authz/context";
import { orNotFound } from "@/server/not-found";

export const metadata: Metadata = { title: "Messages" };

export default async function InboxPage({ searchParams }: PageProps<"/messages">) {
  const ctx = await requireStaffPage();
  const all = (await searchParams).show === "all";
  const threads = await orNotFound(listInbox(ctx, { mine: !all }));
  const jobOf = new Map(threads.map((t) => [t.id, t.job.id]));

  return (
    <div className="grid max-w-3xl gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-2xl font-semibold">Messages</h1>
        <nav aria-label="Which conversations" className="flex rounded-lg border p-0.5 text-sm">
          {[
            { href: "/messages", label: "My jobs", current: !all },
            { href: "/messages?show=all", label: "All jobs", current: all },
          ].map((v) => (
            <Link
              key={v.href}
              href={v.href}
              aria-current={v.current ? "page" : undefined}
              className={cn(
                "rounded-md px-3 py-1",
                v.current ? "bg-primary text-primary-foreground" : "hover:bg-muted",
              )}
            >
              {v.label}
            </Link>
          ))}
        </nav>
      </div>
      <ThreadList
        threads={threads.map((t) => ({ ...t, lastAuthor: t.lastAuthor?.name ?? null }))}
        hrefFor={(id) => `/jobs/${jobOf.get(id)}/messages/${id}`}
        empty={all ? "No conversations yet." : "No conversations on jobs assigned to you."}
        context
      />
    </div>
  );
}
