import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ReplyForm } from "@/features/messages/components/message-forms";
import { MessageList } from "@/features/messages/components/thread-views";
import { openThread } from "@/features/messages/server/service";
import { getMyJob } from "@/features/portal/server/service";
import { requireClientPage } from "@/server/authz/context";
import { orNotFound } from "@/server/not-found";

export const metadata: Metadata = { title: "Conversation" };

export default async function PortalThreadPage({ params }: PageProps<"/portal/jobs/[id]/messages/[threadId]">) {
  const { id, threadId } = await params;
  const ctx = await requireClientPage();
  const job = await orNotFound(getMyJob(ctx, id));
  const thread = await orNotFound(openThread(ctx, threadId));
  if (thread.engagementId !== job.id) notFound();

  return (
    <div className="grid max-w-3xl gap-6">
      <div className="grid gap-1">
        <Link href={`/portal/jobs/${job.id}`} className="text-sm underline-offset-4 hover:underline">
          ← {job.name}
        </Link>
        <h1 className="text-2xl font-semibold">{thread.subject}</h1>
      </div>
      <MessageList messages={thread.messages} userId={ctx.userId} viewer="client" />
      <ReplyForm engagementId={job.id} threadId={thread.id} />
    </div>
  );
}
