import "server-only";
import type { RequestItemStatus } from "@/generated/prisma/enums";
import { recordActivity } from "@/features/activity/server/service";
import { recordAudit } from "@/features/audit/server/audit";
import { appLink, assertJobFeature, loadJob, notify, portalUsersFor } from "@/features/portal/server/access";
import { formatDate } from "@/lib/dates";
import { assertStaff, type AuthContext } from "@/server/authz/guards";
import { documentScope, engagementScope } from "@/server/authz/scope";
import { db, type DbTx } from "@/server/db";
import { NotFoundError, ValidationError } from "@/server/errors";
import type { CreateRequestInput, ReviewItemInput } from "../schemas";

/** Staff: send a checklist of documents the client should upload for a job. */
export async function createDocumentRequest(ctx: AuthContext, engagementId: string, input: CreateRequestInput) {
  assertStaff(ctx);
  assertJobFeature(ctx, "write");
  const job = await loadJob(ctx, engagementId);
  if (job.status === "CLOSED") throw new ValidationError("This job is closed.");

  const categoryIds = [...new Set(input.items.map((i) => i.categoryId))];
  const found = await db.documentCategory.count({ where: { id: { in: categoryIds } } });
  if (found !== categoryIds.length) throw new ValidationError("Choose a category for every item.");

  const request = await db.$transaction(async (tx) => {
    const r = await tx.documentRequest.create({
      data: {
        engagementId: job.id,
        title: input.title,
        message: input.message,
        dueDate: input.dueDate,
        createdById: ctx.userId,
        sentAt: new Date(),
        items: {
          create: input.items.map((item, i) => ({
            label: item.label,
            description: item.description,
            categoryId: item.categoryId,
            required: item.required,
            sortOrder: i,
          })),
        },
      },
      select: { id: true },
    });
    await recordActivity(
      {
        clientId: job.clientId,
        engagementId: job.id,
        actorId: ctx.userId,
        type: "request.sent",
        summary: `Document request sent: ${input.title} (${input.items.length} item${input.items.length === 1 ? "" : "s"})`,
      },
      tx,
    );
    await recordAudit(
      {
        action: "document_request.create",
        actorId: ctx.userId,
        actorRole: ctx.role,
        entityType: "DocumentRequest",
        entityId: r.id,
        clientId: job.clientId,
        metadata: { items: input.items.length },
      },
      { tx },
    );
    return r;
  });

  const recipients = await portalUsersFor(job.clientId);
  await notify(
    recipients.map((u) => u.email),
    "Documents requested",
    `Your accountant has asked for some documents${input.dueDate ? ` by ${formatDate(input.dueDate)}` : ""}.\n\nSign in to your client portal to see the list and upload them:\n\n${appLink(`/portal/jobs/${job.id}`)}`,
  );
  return request;
}

/** Requests on a job with their items and (visible) uploads. Clients don't see cancelled requests. */
export async function listJobRequests(ctx: AuthContext, engagementId: string) {
  assertJobFeature(ctx, "read");
  await loadJob(ctx, engagementId);
  return db.documentRequest.findMany({
    where: { engagementId, ...(ctx.kind === "client" ? { status: { not: "CANCELLED" } } : {}) },
    orderBy: [{ createdAt: "desc" }],
    select: {
      id: true,
      title: true,
      message: true,
      dueDate: true,
      status: true,
      sentAt: true,
      createdBy: { select: { name: true } },
      items: {
        orderBy: { sortOrder: "asc" },
        select: {
          id: true,
          label: true,
          description: true,
          required: true,
          status: true,
          reviewNote: true,
          category: { select: { id: true, name: true } },
          documents: {
            where: documentScope(ctx),
            orderBy: { createdAt: "asc" },
            select: { id: true, originalName: true, sizeBytes: true, scanStatus: true, createdAt: true },
          },
        },
      },
    },
  });
}

/** Items a portal user still has to act on, across all their jobs (portal home). */
export async function listOutstandingItems(ctx: AuthContext) {
  if (ctx.kind !== "client") return [];
  return db.documentRequestItem.findMany({
    where: {
      status: { in: ["PENDING", "REJECTED"] },
      request: { status: "OPEN", engagement: engagementScope(ctx) },
    },
    orderBy: [{ request: { dueDate: { sort: "asc", nulls: "last" } } }, { sortOrder: "asc" }],
    take: 100,
    select: {
      id: true,
      label: true,
      status: true,
      request: {
        select: {
          dueDate: true,
          engagement: { select: { id: true, name: true, client: { select: { displayName: true } } } },
        },
      },
    },
  });
}

const DONE: readonly RequestItemStatus[] = ["ACCEPTED", "NOT_APPLICABLE"];

/** A request is complete once every required item is accepted or not needed, and nothing awaits review. */
export function isRequestComplete(items: { status: RequestItemStatus; required: boolean }[]) {
  return items.every((i) => DONE.includes(i.status) || (!i.required && i.status === "PENDING"));
}

async function syncRequestStatus(tx: DbTx, requestId: string) {
  const request = await tx.documentRequest.findUniqueOrThrow({
    where: { id: requestId },
    select: { status: true, items: { select: { status: true, required: true } } },
  });
  if (request.status === "CANCELLED") return request.status;
  const status = isRequestComplete(request.items) ? "COMPLETE" : "OPEN";
  if (status !== request.status) await tx.documentRequest.update({ where: { id: requestId }, data: { status } });
  return status;
}

/** Staff: accept an upload, ask for another, mark not needed, or reset an item. */
export async function reviewRequestItem(ctx: AuthContext, input: ReviewItemInput) {
  assertStaff(ctx);
  assertJobFeature(ctx, "write");
  const item = await db.documentRequestItem.findUnique({
    where: { id: input.itemId },
    select: {
      id: true,
      label: true,
      status: true,
      requestId: true,
      request: { select: { engagementId: true, status: true } },
    },
  });
  if (!item) throw new NotFoundError("Request item");
  const job = await loadJob(ctx, item.request.engagementId);
  if (item.request.status === "CANCELLED") throw new ValidationError("This request was cancelled.");
  if (input.status === "ACCEPTED" && item.status !== "SUBMITTED" && item.status !== "ACCEPTED") {
    throw new ValidationError("Nothing has been uploaded for this item yet.");
  }

  return db.$transaction(async (tx) => {
    await tx.documentRequestItem.update({
      where: { id: item.id },
      data: { status: input.status, reviewNote: input.status === "REJECTED" ? input.reviewNote : null },
    });
    const requestStatus = await syncRequestStatus(tx, item.requestId);
    await recordAudit(
      {
        action: "document_request.item.review",
        actorId: ctx.userId,
        actorRole: ctx.role,
        entityType: "DocumentRequestItem",
        entityId: item.id,
        clientId: job.clientId,
        metadata: { from: item.status, to: input.status },
      },
      { tx },
    );
    return { requestStatus };
  });
}

/** Staff: withdraw a request (uploads already made are kept). */
export async function cancelDocumentRequest(ctx: AuthContext, requestId: string) {
  assertStaff(ctx);
  assertJobFeature(ctx, "write");
  const request = await db.documentRequest.findUnique({
    where: { id: requestId },
    select: { id: true, engagementId: true, status: true, title: true },
  });
  if (!request) throw new NotFoundError("Request");
  const job = await loadJob(ctx, request.engagementId);
  if (request.status === "CANCELLED") return;
  await db.$transaction(async (tx) => {
    await tx.documentRequest.update({ where: { id: request.id }, data: { status: "CANCELLED" } });
    await recordActivity(
      {
        clientId: job.clientId,
        engagementId: job.id,
        actorId: ctx.userId,
        type: "request.cancelled",
        summary: `Document request cancelled: ${request.title}`,
      },
      tx,
    );
    await recordAudit(
      {
        action: "document_request.cancel",
        actorId: ctx.userId,
        actorRole: ctx.role,
        entityType: "DocumentRequest",
        entityId: request.id,
        clientId: job.clientId,
      },
      { tx },
    );
  });
}

/** Called after a client upload: lets the job's team know. */
export async function notifyTeamOfUpload(engagementId: string) {
  const job = await db.engagement.findUnique({
    where: { id: engagementId },
    select: {
      id: true,
      name: true,
      client: { select: { displayName: true } },
      preparer: { select: { email: true, isActive: true } },
      partner: { select: { email: true, isActive: true } },
    },
  });
  if (!job) return;
  const to = [job.preparer, job.partner].filter((u) => u?.isActive).map((u) => u!.email);
  await notify(
    to,
    `New upload: ${job.client.displayName}`,
    `${job.client.displayName} uploaded a document for ${job.name}.\n\n${appLink(`/jobs/${job.id}`)}`,
  );
}
