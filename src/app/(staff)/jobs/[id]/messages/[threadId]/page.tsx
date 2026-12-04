import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ReplyForm } from "@/features/messages/components/message-forms";
import { MessageList } from "@/features/messages/components/thread-views";
import { openThread } from "@/features/messages/server/service";
import { getEngagement } from "@/features/engagements/server/service";
import { can, requireStaffPage } from "@/server/authz/context";
import { orNotFound } from "@/server/not-found";

export const metadata: Metadata = { title: "Conversation" };

export default async function StaffThreadPage({ params }: PageProps<"/jobs/[id]/messages/[threadId]">) {
  const { id, threadId } = await params;
  const ctx = await requireStaffPage();
  const job = await orNotFound(getEngagement(ctx, id));
  const thread = await orNotFound(openThread(ctx, threadId));
  if (thread.engagementId !== job.id) notFound();

  return (
    <div className="grid max-w-3xl gap-6">
      <div className="grid gap-1">
        <Link href={`/jobs/${job.id}`} className="text-sm underline-offset-4 hover:underline">
          ← {job.name} · {job.client.displayName}
        </Link>
        <h1 className="text-2xl font-semibold">{thread.subject}</h1>
      </div>
      <MessageList messages={thread.messages} userId={ctx.userId} viewer="staff" />
      {can(ctx, "engagement:write") && <ReplyForm engagementId={job.id} threadId={thread.id} />}
    </div>
  );
}
