import { describe, expect, it } from "vitest";
import { CreateRequestSchema, ReviewItemSchema, UploadTargetSchema } from "@/features/documents/schemas";
import {
  cancelDocumentRequest,
  createDocumentRequest,
  listJobRequests,
  listOutstandingItems,
  reviewRequestItem,
} from "@/features/documents/server/requests";
import {
  groupDocuments,
  issueDownloadUrl,
  listClientDocuments,
  listJobDocuments,
  setDocumentVisibility,
  uploadDocument,
} from "@/features/documents/server/service";
import { EICAR_TEST_STRING } from "@/integrations/virus-scan/stub";
import { db } from "@/server/db";
import { ForbiddenError, ValidationError } from "@/server/errors";
import { MemoryObjectStore, objectStore } from "@/server/storage";
import { categoryId, makeJob, makePortalUser, makeStaff, pdfFile } from "./helpers";

const store = () => objectStore() as MemoryObjectStore;
const target = (t: Record<string, unknown>) => UploadTargetSchema.parse(t);

async function jobWithRequest(items = [{ label: "P60", required: true }]) {
  const job = await makeJob();
  const portal = await makePortalUser([job.clientId]);
  const cat = await categoryId("EMPLOYMENT");
  const input = CreateRequestSchema.parse({
    title: "Documents for your 2025/26 return",
    items: items.map((i) => ({ ...i, categoryId: cat })),
  });
  const { id: requestId } = await createDocumentRequest(job.staff, job.id, input);
  const [request] = await listJobRequests(portal, job.id);
  return { ...job, portal, requestId, request: request! };
}

const review = (status: string, itemId: string, reviewNote?: string) =>
  ReviewItemSchema.parse({ itemId, status, reviewNote });

describe("document requests and client uploads", () => {
  it("client uploads against an item: stored encrypted under an ID-only key, scanned, item submitted", async () => {
    const { portal, request, clientId, id: jobId, staff } = await jobWithRequest();
    const item = request.items[0]!;
    expect(item.status).toBe("PENDING");
    expect(await listOutstandingItems(portal)).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: item.id, label: "P60" })]),
    );

    const up = await uploadDocument(portal, target({ requestItemId: item.id }), pdfFile("John Smith P60.pdf"));
    expect(up).toMatchObject({ scanStatus: "CLEAN", engagementId: jobId });

    const doc = await db.document.findUniqueOrThrow({ where: { id: up.id }, include: { category: true } });
    expect(doc).toMatchObject({
      clientId,
      engagementId: jobId,
      requestItemId: item.id,
      taxYear: 2026,
      originalName: "John Smith P60.pdf",
      mimeType: "application/pdf",
      visibleToClient: true,
      uploadedById: portal.userId,
    });
    expect(doc.category.code).toBe("EMPLOYMENT");
    expect(doc.sha256).toMatch(/^[0-9a-f]{64}$/);
    // Organised by client / year / category, and no personal data in the key
    expect(doc.storageKey).toMatch(new RegExp(`^clients/${clientId}/2026/employment/[0-9a-f-]{36}$`));
    expect(doc.storageKey).not.toContain("Smith");
    expect(store().objects.get(doc.storageKey)).toMatchObject({ contentType: "application/pdf" });

    const [after] = await listJobRequests(staff, jobId);
    expect(after!.items[0]).toMatchObject({ status: "SUBMITTED", documents: [{ id: up.id, scanStatus: "CLEAN" }] });
    expect((await listOutstandingItems(portal)).map((i) => i.id)).not.toContain(item.id);

    const audit = await db.auditLog.findFirst({ where: { action: "document.upload", entityId: up.id } });
    expect(audit).toMatchObject({ actorId: portal.userId, clientId });
    expect(JSON.stringify(audit!.metadata)).not.toContain("Smith");
  });

  it("issues 60-second download URLs and audits each one", async () => {
    const { portal, request, staff } = await jobWithRequest();
    const up = await uploadDocument(portal, target({ requestItemId: request.items[0]!.id }), pdfFile());
    const url = await issueDownloadUrl(portal, up.id);
    expect(url).toContain("X-Amz-Expires=60");
    await issueDownloadUrl(staff, up.id);
    const audits = await db.auditLog.findMany({ where: { action: "document.download", entityId: up.id } });
    expect(audits.map((a) => a.actorId).sort()).toEqual([portal.userId, staff.userId].sort());
  });

  it("staff review: accept completes the request; reject needs a note and reopens the item", async () => {
    const {
      portal,
      request,
      staff,
      id: jobId,
    } = await jobWithRequest([
      { label: "P60", required: true },
      { label: "P11D", required: false },
    ]);
    const [p60, p11d] = request.items;
    await expect(reviewRequestItem(staff, review("ACCEPTED", p60!.id))).rejects.toThrow(ValidationError);
    expect(() => review("REJECTED", p60!.id)).toThrow();

    await uploadDocument(portal, target({ requestItemId: p60!.id }), pdfFile());
    await reviewRequestItem(staff, review("REJECTED", p60!.id, "This is last year's P60."));
    let [r] = await listJobRequests(portal, jobId);
    expect(r!.items[0]).toMatchObject({ status: "REJECTED", reviewNote: "This is last year's P60." });

    await uploadDocument(portal, target({ requestItemId: p60!.id }), pdfFile("p60-2026.pdf"));
    const { requestStatus } = await reviewRequestItem(staff, review("ACCEPTED", p60!.id));
    // The optional P11D is still pending: that doesn't hold the request open.
    expect(requestStatus).toBe("COMPLETE");
    [r] = await listJobRequests(staff, jobId);
    expect(r).toMatchObject({ status: "COMPLETE" });
    expect(r!.items[1]).toMatchObject({ id: p11d!.id, status: "PENDING" });

    // Accepted items no longer take uploads
    await expect(uploadDocument(portal, target({ requestItemId: p60!.id }), pdfFile())).rejects.toThrow(
      "isn't accepting uploads",
    );
  });

  it("an infected upload is removed, never downloadable, and the item is asked for again", async () => {
    const { portal, request } = await jobWithRequest();
    const item = request.items[0]!;
    const up = await uploadDocument(portal, target({ requestItemId: item.id }), pdfFile("p60.pdf", EICAR_TEST_STRING));
    expect(up.scanStatus).toBe("INFECTED");
    const doc = await db.document.findUniqueOrThrow({ where: { id: up.id } });
    expect(store().objects.has(doc.storageKey)).toBe(false);
    await expect(issueDownloadUrl(portal, up.id)).rejects.toThrow("failed a virus check");
    const after = await db.documentRequestItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after).toMatchObject({ status: "REJECTED", reviewNote: expect.stringContaining("virus") });
    expect(await db.auditLog.count({ where: { action: "document.scan.infected", entityId: up.id } })).toBe(1);
  });

  it("pending scans are not downloadable", async () => {
    const { portal, request } = await jobWithRequest();
    const up = await uploadDocument(portal, target({ requestItemId: request.items[0]!.id }), pdfFile());
    await db.document.update({ where: { id: up.id }, data: { scanStatus: "PENDING" } });
    await expect(issueDownloadUrl(portal, up.id)).rejects.toThrow("still being checked");
  });

  it("checks file content, not just the name", async () => {
    const { portal, request } = await jobWithRequest();
    const exe = new File([new Uint8Array([0x4d, 0x5a, 0x90, 0, 1, 2])], "p60.pdf");
    await expect(uploadDocument(portal, target({ requestItemId: request.items[0]!.id }), exe)).rejects.toThrow(
      "doesn't look like a PDF",
    );
    expect(await db.document.count({ where: { requestItemId: request.items[0]!.id } })).toBe(0);
  });

  it("cancelled requests disappear from the portal and stop taking uploads", async () => {
    const { portal, request, staff, requestId, id: jobId } = await jobWithRequest();
    await cancelDocumentRequest(staff, requestId);
    expect(await listJobRequests(portal, jobId)).toEqual([]);
    expect((await listJobRequests(staff, jobId))[0]).toMatchObject({ status: "CANCELLED" });
    await expect(uploadDocument(portal, target({ requestItemId: request.items[0]!.id }), pdfFile())).rejects.toThrow(
      ValidationError,
    );
  });

  it("staff uploads are private until shared; documents group by year and category", async () => {
    const job = await makeJob();
    const portal = await makePortalUser([job.clientId]);
    const other = await categoryId("OTHER");
    const hidden = await uploadDocument(
      job.staff,
      target({ engagementId: job.id, categoryId: other }),
      pdfFile("working papers.pdf"),
    );
    const shared = await uploadDocument(
      job.staff,
      target({ engagementId: job.id, categoryId: other, visibleToClient: "on" }),
      pdfFile("draft return.pdf"),
    );
    const general = await uploadDocument(
      job.staff,
      target({ clientId: job.clientId, categoryId: other, visibleToClient: "on" }),
      pdfFile("engagement letter.pdf"),
    );

    expect((await listJobDocuments(portal, job.id)).map((d) => d.id)).toEqual([shared.id]);
    await expect(issueDownloadUrl(portal, hidden.id)).rejects.toThrow("not found");
    await setDocumentVisibility(job.staff, hidden.id, true);
    expect((await listJobDocuments(portal, job.id)).map((d) => d.id).sort()).toEqual([hidden.id, shared.id].sort());

    const docs = await listClientDocuments(portal, job.clientId);
    const groups = groupDocuments(docs);
    expect(groups.map((g) => g.taxYear)).toEqual([2026, null]);
    expect(groups[1]!.categories[0]!.documents.map((d) => d.id)).toEqual([general.id]);
  });

  it("portal users can't upload to a client without a job, and admins can't see documents", async () => {
    const job = await makeJob();
    const portal = await makePortalUser([job.clientId]);
    const other = await categoryId("OTHER");
    await expect(
      uploadDocument(portal, target({ clientId: job.clientId, categoryId: other }), pdfFile()),
    ).rejects.toThrow(ForbiddenError);
    const admin = await makeStaff("ADMIN");
    await expect(listJobDocuments(admin, job.id)).rejects.toThrow(ForbiddenError);
    await expect(listJobRequests(admin, job.id)).rejects.toThrow(ForbiddenError);
  });
});
