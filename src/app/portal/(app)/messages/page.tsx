import type { Metadata } from "next";
import { ThreadList } from "@/features/messages/components/thread-views";
import { listMyThreads } from "@/features/messages/server/service";
import { requireClientPage } from "@/server/authz/context";

export const metadata: Metadata = { title: "Messages" };

export default async function PortalMessagesPage() {
  const ctx = await requireClientPage();
  const threads = await listMyThreads(ctx);
  const jobOf = new Map(threads.map((t) => [t.id, t.engagementId]));
  return (
    <div className="grid max-w-3xl gap-6">
      <h1 className="text-2xl font-semibold">Messages</h1>
      <p className="text-muted-foreground text-sm">To start a new conversation, open the return it&apos;s about.</p>
      <ThreadList
        threads={threads}
        hrefFor={(id) => `/portal/jobs/${jobOf.get(id)}/messages/${id}`}
        empty="No messages yet."
        context
      />
    </div>
  );
}
