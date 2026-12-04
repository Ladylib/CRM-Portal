import "server-only";
import { recordActivity } from "@/features/activity/server/service";
import { recordAudit } from "@/features/audit/server/audit";
import { appLink, assertJobFeature, loadJob, notify, portalUsersFor } from "@/features/portal/server/access";
import { assertCan, assertStaff, type AuthContext } from "@/server/authz/guards";
import { engagementScope } from "@/server/authz/scope";
import { db, type DbTx } from "@/server/db";
import { NotFoundError } from "@/server/errors";
import type { NewThreadInput, ReplyInput } from "../schemas";

/**
 * Secure messaging, threaded per job. Staff and the client's portal users share each thread.
 * Notification emails never contain the message itself, only a link to sign in and read it.
 */

const EPOCH = new Date(0);

type ThreadRow = {
  lastMessageAt: Date;
  readStates: { lastReadAt: Date }[];
};

const isUnread = (t: ThreadRow) => t.lastMessageAt > (t.readStates[0]?.lastReadAt ?? EPOCH);

/** A thread the user may reach (through its job), or NotFound. */
async function loadThread(ctx: AuthContext, threadId: string, tx: DbTx = db) {
  const thread = await tx.messageThread.findFirst({
    where: { id: threadId, engagement: engagementScope(ctx) },
    select: { id: true, subject: true, engagementId: true },
  });
  if (!thread) throw new NotFoundError("Conversation");
  return thread;
}

async function markRead(tx: DbTx, threadId: string, userId: string, at = new Date()) {
  await tx.threadReadState.upsert({
    where: { threadId_userId: { threadId, userId } },
    create: { threadId, userId, lastReadAt: at },
    update: { lastReadAt: at },
  });
}

export async function listJobThreads(ctx: AuthContext, engagementId: string) {
  assertJobFeature(ctx, "read");
  await loadJob(ctx, engagementId);
  const threads = await db.messageThread.findMany({
    where: { engagementId },
    orderBy: { lastMessageAt: "desc" },
    select: {
      id: true,
      subject: true,
      lastMessageAt: true,
      _count: { select: { messages: true } },
      readStates: { where: { userId: ctx.userId }, select: { lastReadAt: true } },
      messages: { orderBy: { createdAt: "desc" }, take: 1, select: { author: { select: { name: true } } } },
    },
  });
  return threads.map((t) => ({
    id: t.id,
    subject: t.subject,
    lastMessageAt: t.lastMessageAt,
    messageCount: t._count.messages,
    lastAuthor: t.messages[0]?.author.name ?? null,
    unread: isUnread(t),
  }));
}

/** Messages in a thread, oldest first. Viewing marks the thread read for this user. */
export async function openThread(ctx: AuthContext, threadId: string) {
  assertJobFeature(ctx, "read");
  const thread = await loadThread(ctx, threadId);
  const messages = await db.message.findMany({
    where: { threadId: thread.id },
    orderBy: { createdAt: "asc" },
    take: 500,
    select: {
      id: true,
      body: true,
      createdAt: true,
      author: { select: { id: true, name: true, role: true } },
    },
  });
  await markRead(db, thread.id, ctx.userId);
  return { ...thread, messages };
}

async function notifyOtherSide(ctx: AuthContext, engagementId: string, threadId: string) {
  const job = await db.engagement.findUnique({
    where: { id: engagementId },
    select: {
      id: true,
      name: true,
      clientId: true,
      client: { select: { displayName: true } },
      preparer: { select: { email: true, isActive: true } },
      partner: { select: { email: true, isActive: true } },
    },
  });
  if (!job) return;
  if (ctx.kind === "client") {
    const to = [job.preparer, job.partner].filter((u) => u?.isActive).map((u) => u!.email);
    await notify(
      to,
      `New message: ${job.client.displayName}`,
      `${job.client.displayName} sent a message about ${job.name}.\n\n${appLink(`/jobs/${job.id}/messages/${threadId}`)}`,
    );
  } else {
    const users = await portalUsersFor(job.clientId);
    await notify(
      users.map((u) => u.email),
      "You have a new message",
      `Your accountant sent you a message. Sign in to your client portal to read it:\n\n${appLink(`/portal/jobs/${job.id}/messages/${threadId}`)}`,
    );
  }
}

/** Starts a conversation on a job (staff or the client). */
export async function startThread(ctx: AuthContext, engagementId: string, input: NewThreadInput) {
  assertJobFeature(ctx, ctx.kind === "staff" ? "write" : "read");
  const job = await loadJob(ctx, engagementId);
  const thread = await db.$transaction(async (tx) => {
    const now = new Date();
    const t = await tx.messageThread.create({
      data: {
        engagementId: job.id,
        subject: input.subject,
        lastMessageAt: now,
        messages: { create: { authorId: ctx.userId, body: input.body, createdAt: now } },
      },
      select: { id: true },
    });
    await markRead(tx, t.id, ctx.userId, now);
    await recordActivity(
      {
        clientId: job.clientId,
        engagementId: job.id,
        actorId: ctx.userId,
        type: "message.thread_started",
        summary: ctx.kind === "client" ? "Client started a conversation" : "Conversation started",
        metadata: { threadId: t.id },
      },
      tx,
    );
    await recordAudit(
      {
        action: "message.thread.create",
        actorId: ctx.userId,
        actorRole: ctx.role,
        entityType: "MessageThread",
        entityId: t.id,
        clientId: job.clientId,
      },
      { tx },
    );
    return t;
  });
  await notifyOtherSide(ctx, job.id, thread.id);
  return thread;
}

export async function reply(ctx: AuthContext, threadId: string, input: ReplyInput) {
  assertJobFeature(ctx, ctx.kind === "staff" ? "write" : "read");
  const thread = await loadThread(ctx, threadId);
  const job = await loadJob(ctx, thread.engagementId);
  const message = await db.$transaction(async (tx) => {
    const now = new Date();
    const m = await tx.message.create({
      data: { threadId: thread.id, authorId: ctx.userId, body: input.body, createdAt: now },
      select: { id: true },
    });
    await tx.messageThread.update({ where: { id: thread.id }, data: { lastMessageAt: now } });
    await markRead(tx, thread.id, ctx.userId, now);
    await recordAudit(
      {
        action: "message.post",
        actorId: ctx.userId,
        actorRole: ctx.role,
        entityType: "Message",
        entityId: m.id,
        clientId: job.clientId,
        metadata: { threadId: thread.id },
      },
      { tx },
    );
    return m;
  });
  await notifyOtherSide(ctx, job.id, thread.id);
  return message;
}

/** Unread conversations across every job the portal user can see (portal navigation badge). */
export async function countUnreadThreads(ctx: AuthContext) {
  const threads = await db.messageThread.findMany({
    where: { engagement: engagementScope(ctx) },
    select: { lastMessageAt: true, readStates: { where: { userId: ctx.userId }, select: { lastReadAt: true } } },
    take: 1000,
  });
  return threads.filter(isUnread).length;
}

/** Staff inbox: recent conversations, optionally only on jobs assigned to me. */
export async function listInbox(ctx: AuthContext, opts: { mine: boolean }) {
  assertStaff(ctx);
  assertCan(ctx, "client:readSensitive");
  const threads = await db.messageThread.findMany({
    where: opts.mine
      ? {
          engagement: {
            OR: [{ preparerId: ctx.userId }, { reviewerId: ctx.userId }, { partnerId: ctx.userId }],
          },
        }
      : {},
    orderBy: { lastMessageAt: "desc" },
    take: 100,
    select: {
      id: true,
      subject: true,
      lastMessageAt: true,
      engagement: { select: { id: true, name: true, client: { select: { displayName: true } } } },
      readStates: { where: { userId: ctx.userId }, select: { lastReadAt: true } },
      messages: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { author: { select: { name: true, role: true } } },
      },
    },
  });
  return threads.map((t) => ({
    id: t.id,
    subject: t.subject,
    lastMessageAt: t.lastMessageAt,
    job: t.engagement,
    lastAuthor: t.messages[0]?.author ?? null,
    unread: isUnread(t),
  }));
}

/** Portal: conversations across all the user's jobs, newest first. */
export async function listMyThreads(ctx: AuthContext) {
  if (ctx.kind !== "client") return [];
  const threads = await db.messageThread.findMany({
    where: { engagement: engagementScope(ctx) },
    orderBy: { lastMessageAt: "desc" },
    take: 100,
    select: {
      id: true,
      subject: true,
      lastMessageAt: true,
      engagementId: true,
      engagement: { select: { name: true, client: { select: { displayName: true } } } },
      readStates: { where: { userId: ctx.userId }, select: { lastReadAt: true } },
      messages: { orderBy: { createdAt: "desc" }, take: 1, select: { author: { select: { name: true } } } },
    },
  });
  return threads.map((t) => ({
    id: t.id,
    subject: t.subject,
    lastMessageAt: t.lastMessageAt,
    engagementId: t.engagementId,
    job: t.engagement,
    lastAuthor: t.messages[0]?.author.name ?? null,
    unread: isUnread(t),
  }));
}
