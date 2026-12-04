import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { recordActivity } from "@/features/activity/server/service";
import { recordAudit } from "@/features/audit/server/audit";
import { assertJobFeature, loadJob } from "@/features/portal/server/access";
import { virusScanner } from "@/integrations/virus-scan";
import { assertCan, assertStaff, type AuthContext } from "@/server/authz/guards";
import { clientScope, documentScope } from "@/server/authz/scope";
import { db } from "@/server/db";
import { NotFoundError, ValidationError } from "@/server/errors";
import { logger } from "@/server/logger";
import { documentStorageKey, objectStore } from "@/server/storage";
import { checkUpload } from "../file-types";
import type { UploadTarget } from "../schemas";

export function listDocumentCategories() {
  return db.documentCategory.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
}

/** Item states that still accept uploads. */
const UPLOADABLE_ITEM = ["PENDING", "SUBMITTED", "REJECTED"] as const;

type ResolvedTarget = {
  clientId: string;
  engagementId: string | null;
  requestItemId: string | null;
  categoryId: string;
  taxYear: number | null;
  visibleToClient: boolean;
};

/** Works out (and authorises) where an upload belongs. Never trusts IDs without a scoped lookup. */
async function resolveTarget(ctx: AuthContext, target: UploadTarget): Promise<ResolvedTarget> {
  if (target.requestItemId) {
    const item = await db.documentRequestItem.findUnique({
      where: { id: target.requestItemId },
      select: { id: true, status: true, categoryId: true, request: { select: { engagementId: true, status: true } } },
    });
    if (!item) throw new NotFoundError("Request");
    const job = await loadJob(ctx, item.request.engagementId); // scoped: NotFound for other clients
    if (ctx.kind === "client" && job.status === "CLOSED") throw new ValidationError("This job is closed.");
    if (item.request.status !== "OPEN" || !(UPLOADABLE_ITEM as readonly string[]).includes(item.status)) {
      throw new ValidationError("This item isn't accepting uploads any more.");
    }
    return {
      clientId: job.clientId,
      engagementId: job.id,
      requestItemId: item.id,
      categoryId: item.categoryId,
      taxYear: job.taxYear,
      visibleToClient: ctx.kind === "client" || target.visibleToClient,
    };
  }

  if (!target.categoryId) throw new ValidationError("Choose a category.", { categoryId: ["Choose a category."] });
  const category = await db.documentCategory.findUnique({ where: { id: target.categoryId }, select: { id: true } });
  if (!category) throw new ValidationError("Choose a category.", { categoryId: ["Choose a category."] });

  if (target.engagementId) {
    const job = await loadJob(ctx, target.engagementId);
    if (ctx.kind === "client" && job.status === "CLOSED") throw new ValidationError("This job is closed.");
    return {
      clientId: job.clientId,
      engagementId: job.id,
      requestItemId: null,
      categoryId: category.id,
      taxYear: job.taxYear,
      visibleToClient: ctx.kind === "client" || target.visibleToClient,
    };
  }

  // Client-level upload (no job): staff only.
  assertStaff(ctx);
  if (!target.clientId) throw new ValidationError("Choose where the document belongs.");
  const client = await db.client.findUnique({ where: { id: target.clientId }, select: { id: true } });
  if (!client) throw new NotFoundError("Client");
  return {
    clientId: client.id,
    engagementId: null,
    requestItemId: null,
    categoryId: category.id,
    taxYear: null,
    visibleToClient: target.visibleToClient,
  };
}

/**
 * Stores an upload: validates type and content, writes it (SSE-encrypted) under an ID-only key,
 * records it as PENDING scan, then runs the virus-scan hook. Client uploads against a request
 * item mark the item as submitted.
 */
export async function uploadDocument(ctx: AuthContext, target: UploadTarget, file: File) {
  assertJobFeature(ctx, "write");
  const where = await resolveTarget(ctx, target);

  const bytes = new Uint8Array(await file.arrayBuffer());
  const check = checkUpload({ name: file.name, size: bytes.byteLength, head: bytes.subarray(0, 8192) });
  if (!check.ok) throw new ValidationError(check.error, { file: [check.error] });

  const category = await db.documentCategory.findUniqueOrThrow({
    where: { id: where.categoryId },
    select: { code: true },
  });
  const storageKey = documentStorageKey({
    clientId: where.clientId,
    taxYear: where.taxYear,
    categoryCode: category.code,
    documentId: randomUUID(),
  });
  await objectStore().put({ key: storageKey, body: bytes, contentType: check.mimeType, filename: check.filename });

  let doc: { id: string };
  try {
    doc = await db.$transaction(async (tx) => {
      const created = await tx.document.create({
        data: {
          clientId: where.clientId,
          engagementId: where.engagementId,
          requestItemId: where.requestItemId,
          categoryId: where.categoryId,
          taxYear: where.taxYear,
          originalName: check.filename,
          mimeType: check.mimeType,
          sizeBytes: bytes.byteLength,
          sha256: createHash("sha256").update(bytes).digest("hex"),
          storageKey,
          uploadedById: ctx.userId,
          visibleToClient: where.visibleToClient,
        },
        select: { id: true },
      });
      if (where.requestItemId) {
        // Uploading answers the item; staff review it next. Accepted/N/A items never get here.
        await tx.documentRequestItem.update({
          where: { id: where.requestItemId },
          data: { status: "SUBMITTED", reviewNote: null },
        });
      }
      await recordActivity(
        {
          clientId: where.clientId,
          engagementId: where.engagementId ?? undefined,
          actorId: ctx.userId,
          type: "document.uploaded",
          summary: ctx.kind === "client" ? "Client uploaded a document" : "Document uploaded",
          metadata: { documentId: created.id },
        },
        tx,
      );
      await recordAudit(
        {
          action: "document.upload",
          actorId: ctx.userId,
          actorRole: ctx.role,
          entityType: "Document",
          entityId: created.id,
          clientId: where.clientId,
          metadata: { sizeBytes: bytes.byteLength, mimeType: check.mimeType, viaRequest: !!where.requestItemId },
        },
        { tx },
      );
      return created;
    });
  } catch (err) {
    await objectStore()
      .delete(storageKey)
      .catch(() => undefined);
    throw err;
  }

  const scanStatus = await scanDocument(doc.id, bytes);
  return { id: doc.id, scanStatus, engagementId: where.engagementId };
}

/**
 * Virus-scan hook. Synchronous for the stub; a real asynchronous scanner would call
 * `applyScanResult` when it reports back. Infected files are deleted from storage at once.
 */
export async function scanDocument(documentId: string, bytes: Uint8Array) {
  const doc = await db.document.findUniqueOrThrow({ where: { id: documentId }, select: { mimeType: true } });
  let verdict;
  try {
    verdict = await virusScanner().scan({ bytes, mimeType: doc.mimeType });
  } catch (err) {
    logger.error({ documentId, err: err instanceof Error ? err.message : "unknown" }, "virus scan failed");
    verdict = { status: "ERROR" as const, reason: "scanner unavailable" };
  }
  return applyScanResult(documentId, verdict.status);
}

export async function applyScanResult(documentId: string, status: "CLEAN" | "INFECTED" | "ERROR") {
  const doc = await db.document.update({
    where: { id: documentId },
    data: { scanStatus: status, scannedAt: new Date() },
    select: { id: true, clientId: true, storageKey: true, requestItemId: true },
  });
  if (status === "INFECTED") {
    await objectStore()
      .delete(doc.storageKey)
      .catch(() => undefined);
    if (doc.requestItemId) {
      // Unless something else valid was uploaded for the item, ask for it again.
      const others = await db.document.count({
        where: {
          requestItemId: doc.requestItemId,
          id: { not: doc.id },
          deletedAt: null,
          scanStatus: { not: "INFECTED" },
        },
      });
      if (others === 0) {
        await db.documentRequestItem.updateMany({
          where: { id: doc.requestItemId, status: "SUBMITTED" },
          data: { status: "REJECTED", reviewNote: "The file failed a virus check. Please upload a clean copy." },
        });
      }
    }
    await recordAudit({
      action: "document.scan.infected",
      entityType: "Document",
      entityId: doc.id,
      clientId: doc.clientId,
    });
  }
  return status;
}

const documentSelect = {
  id: true,
  originalName: true,
  mimeType: true,
  sizeBytes: true,
  scanStatus: true,
  taxYear: true,
  visibleToClient: true,
  createdAt: true,
  engagementId: true,
  requestItemId: true,
  category: { select: { id: true, code: true, name: true } },
  uploadedBy: { select: { name: true, role: true } },
  engagement: { select: { id: true, name: true } },
} as const;

/** Documents on one job (staff job page, portal job page). */
export async function listJobDocuments(ctx: AuthContext, engagementId: string) {
  assertJobFeature(ctx, "read");
  await loadJob(ctx, engagementId);
  return db.document.findMany({
    where: { AND: [{ engagementId }, documentScope(ctx)] },
    orderBy: [{ createdAt: "desc" }],
    select: documentSelect,
  });
}

/** All documents for a client, newest tax year first (staff client page, portal documents page). */
export async function listClientDocuments(ctx: AuthContext, clientId: string) {
  assertJobFeature(ctx, "read");
  const client = await db.client.findFirst({
    where: {
      AND: [{ id: clientId }, clientScope(ctx), ctx.kind === "client" ? { status: { not: "ARCHIVED" } } : {}],
    },
    select: { id: true },
  });
  if (!client) throw new NotFoundError("Client");
  return db.document.findMany({
    where: { AND: [{ clientId }, documentScope(ctx)] },
    orderBy: [{ taxYear: { sort: "desc", nulls: "last" } }, { category: { sortOrder: "asc" } }, { createdAt: "desc" }],
    select: documentSelect,
  });
}

/** Groups documents by tax year, then category (both already sorted). */
export function groupDocuments<T extends { taxYear: number | null; category: { name: string } }>(docs: T[]) {
  const years = new Map<number | null, Map<string, T[]>>();
  for (const d of docs) {
    const cats = years.get(d.taxYear) ?? new Map<string, T[]>();
    years.set(d.taxYear, cats);
    cats.set(d.category.name, [...(cats.get(d.category.name) ?? []), d]);
  }
  return [...years].map(([taxYear, cats]) => ({
    taxYear,
    categories: [...cats].map(([name, documents]) => ({ name, documents })),
  }));
}

/**
 * Issues a short-lived (60s) download URL. Only for documents the user may see and that a
 * scanner has reported CLEAN. Every issue is audited.
 */
export async function issueDownloadUrl(ctx: AuthContext, documentId: string) {
  assertJobFeature(ctx, "read");
  const doc = await db.document.findFirst({
    where: { AND: [{ id: documentId }, documentScope(ctx)] },
    select: { id: true, clientId: true, storageKey: true, scanStatus: true },
  });
  if (!doc) throw new NotFoundError("Document");
  if (doc.scanStatus !== "CLEAN") {
    throw new ValidationError(
      doc.scanStatus === "PENDING"
        ? "This file is still being checked for viruses. Try again shortly."
        : "This file can't be downloaded because it failed a virus check.",
    );
  }
  const url = await objectStore().presignGet(doc.storageKey);
  await recordAudit({
    action: "document.download",
    actorId: ctx.userId,
    actorRole: ctx.role,
    entityType: "Document",
    entityId: doc.id,
    clientId: doc.clientId,
  });
  return url;
}

/** Staff: share a document with the client or hide it. */
export async function setDocumentVisibility(ctx: AuthContext, documentId: string, visible: boolean) {
  assertStaff(ctx);
  assertJobFeature(ctx, "write");
  const doc = await db.document.findFirst({
    where: { id: documentId, deletedAt: null },
    select: { id: true, clientId: true },
  });
  if (!doc) throw new NotFoundError("Document");
  await db.document.update({ where: { id: doc.id }, data: { visibleToClient: visible } });
  await recordAudit({
    action: visible ? "document.share" : "document.unshare",
    actorId: ctx.userId,
    actorRole: ctx.role,
    entityType: "Document",
    entityId: doc.id,
    clientId: doc.clientId,
  });
}

/** Staff: remove a document (soft delete; the stored object is kept for retention). */
export async function deleteDocument(ctx: AuthContext, documentId: string) {
  assertStaff(ctx);
  assertCan(ctx, "client:write");
  assertJobFeature(ctx, "write");
  const doc = await db.document.findFirst({
    where: { id: documentId, deletedAt: null },
    select: { id: true, clientId: true, engagementId: true },
  });
  if (!doc) throw new NotFoundError("Document");
  await db.$transaction(async (tx) => {
    await tx.document.update({ where: { id: doc.id }, data: { deletedAt: new Date() } });
    await recordAudit(
      {
        action: "document.delete",
        actorId: ctx.userId,
        actorRole: ctx.role,
        entityType: "Document",
        entityId: doc.id,
        clientId: doc.clientId,
      },
      { tx },
    );
  });
  return doc;
}
