/**
 * Portal isolation (Phase 4): a portal user linked to client A must be denied every read and
 * write on client B's requests, documents, conversations and signatures, must not reach
 * staff-only operations on their own data, and must not see B's data through any list.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { CreateRequestSchema, ReviewItemSchema, UploadTargetSchema } from "@/features/documents/schemas";
import {
  cancelDocumentRequest,
  createDocumentRequest,
  listJobRequests,
  listOutstandingItems,
  reviewRequestItem,
} from "@/features/documents/server/requests";
import {
  deleteDocument,
  issueDownloadUrl,
  listClientDocuments,
  listJobDocuments,
  setDocumentVisibility,
  uploadDocument,
} from "@/features/documents/server/service";
import { NewThreadSchema, ReplySchema } from "@/features/messages/schemas";
import {
  countUnreadThreads,
  listInbox,
  listJobThreads,
  listMyThreads,
  openThread,
  reply,
  startThread,
} from "@/features/messages/server/service";
import { PortalInviteSchema } from "@/features/portal/schemas";
import { getMyClient, getMyJob, listMyJobs } from "@/features/portal/server/service";
import { invitePortalUser, listPortalAccess, revokePortalAccess } from "@/features/portal/server/users";
import { RequestSignatureSchema, SignSchema } from "@/features/signatures/schemas";
import {
  listJobSignatures,
  listMyPendingSignatures,
  listSigners,
  openSigning,
  requestSignature,
  signEmbedded,
  voidSignature,
} from "@/features/signatures/server/service";
import type { ClientContext } from "@/server/authz/guards";
import { db } from "@/server/db";
import { ForbiddenError, NotFoundError } from "@/server/errors";
import { categoryId, makeClient, makeJob, makePortalUser, pdfFile } from "../helpers";

async function expectDenied(p: Promise<unknown>) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, "operation should have been denied").not.toBeNull();
  expect(err instanceof ForbiddenError || err instanceof NotFoundError, `unexpected error: ${String(err)}`).toBe(true);
}

type World = Awaited<ReturnType<typeof makeWorld>>;

/** A client with a job, a portal user, an open request, a shared and a hidden document, a thread and a signature request. */
async function makeWorld() {
  const job = await makeJob();
  const portal = await makePortalUser([job.clientId]);
  const cat = await categoryId("EMPLOYMENT");
  const { id: requestId } = await createDocumentRequest(
    job.staff,
    job.id,
    CreateRequestSchema.parse({ title: "Docs", items: [{ label: "P60", categoryId: cat, required: true }] }),
  );
  const item = await db.documentRequestItem.findFirstOrThrow({ where: { requestId } });
  const shared = await uploadDocument(portal, UploadTargetSchema.parse({ requestItemId: item.id }), pdfFile());
  const hidden = await uploadDocument(
    job.staff,
    UploadTargetSchema.parse({ engagementId: job.id, categoryId: cat }),
    pdfFile("internal.pdf"),
  );
  const thread = await startThread(job.staff, job.id, NewThreadSchema.parse({ subject: "Hello", body: "Hi there" }));
  const signature = await requestSignature(
    job.staff,
    job.id,
    RequestSignatureSchema.parse({ documentId: shared.id, signerUserId: portal.userId }),
  );
  return {
    ...job,
    portal,
    requestId,
    itemId: item.id,
    sharedDocId: shared.id,
    hiddenDocId: hidden.id,
    threadId: thread.id,
    signatureId: signature.id,
    categoryId: cat,
  };
}

let a: World;
let b: World;
let mallory: ClientContext; // portal user of client A

beforeAll(async () => {
  a = await makeWorld();
  b = await makeWorld();
  mallory = a.portal;
});

describe("portal isolation — another client's data (reads)", () => {
  it("job, client and listings by ID", async () => {
    await expectDenied(getMyJob(mallory, b.id));
    await expectDenied(getMyClient(mallory, b.clientId));
    await expectDenied(listJobRequests(mallory, b.id));
    await expectDenied(listJobDocuments(mallory, b.id));
    await expectDenied(listClientDocuments(mallory, b.clientId));
    await expectDenied(listJobThreads(mallory, b.id));
    await expectDenied(listJobSignatures(mallory, b.id));
  });

  it("documents, threads and signature requests by ID", async () => {
    await expectDenied(issueDownloadUrl(mallory, b.sharedDocId));
    await expectDenied(issueDownloadUrl(mallory, b.hiddenDocId));
    await expectDenied(openThread(mallory, b.threadId));
    await expectDenied(openSigning(mallory, b.signatureId, "x"));
  });

  it("nothing of B's appears in any of A's aggregate lists", async () => {
    const lists = await Promise.all([
      listMyJobs(mallory),
      listOutstandingItems(mallory),
      listMyPendingSignatures(mallory),
      listMyThreads(mallory),
    ]);
    const ids = JSON.stringify(lists);
    for (const id of [b.id, b.clientId, b.itemId, b.signatureId, b.threadId, b.sharedDocId])
      expect(ids).not.toContain(id);
    expect(ids).toContain(a.id); // sanity: A's own data is there
    // B's unread thread doesn't count towards A's badge
    expect(await countUnreadThreads(mallory)).toBe(1);
  });
});

describe("portal isolation — another client's data (writes)", () => {
  it("uploads to B's request item or job are refused and store nothing", async () => {
    const before = await db.document.count({ where: { clientId: b.clientId } });
    await expectDenied(uploadDocument(mallory, UploadTargetSchema.parse({ requestItemId: b.itemId }), pdfFile()));
    await expectDenied(
      uploadDocument(mallory, UploadTargetSchema.parse({ engagementId: b.id, categoryId: b.categoryId }), pdfFile()),
    );
    // Mixing A's job with B's client ID can't redirect the upload either: the job decides the client.
    const up = await uploadDocument(
      mallory,
      UploadTargetSchema.parse({ engagementId: a.id, clientId: b.clientId, categoryId: a.categoryId }),
      pdfFile(),
    );
    expect((await db.document.findUniqueOrThrow({ where: { id: up.id } })).clientId).toBe(a.clientId);
    expect(await db.document.count({ where: { clientId: b.clientId } })).toBe(before);
  });

  it("can't post into or start conversations on B's job", async () => {
    const before = await db.message.count({ where: { threadId: b.threadId } });
    await expectDenied(reply(mallory, b.threadId, ReplySchema.parse({ body: "hi" })));
    await expectDenied(startThread(mallory, b.id, NewThreadSchema.parse({ subject: "x", body: "y" })));
    expect(await db.message.count({ where: { threadId: b.threadId } })).toBe(before);
  });

  it("can't sign B's signature request", async () => {
    await expectDenied(
      signEmbedded(
        mallory,
        b.signatureId,
        SignSchema.parse({ decision: "SIGNED", typedName: mallory.name, agree: "on" }),
      ),
    );
    expect((await db.signatureRequest.findUniqueOrThrow({ where: { id: b.signatureId } })).status).toBe("SENT");
  });
});

describe("portal isolation — staff-only operations on their own client", () => {
  it("requests, reviews and document management", async () => {
    await expectDenied(
      createDocumentRequest(
        mallory,
        a.id,
        CreateRequestSchema.parse({ title: "x", items: [{ label: "y", categoryId: a.categoryId, required: true }] }),
      ),
    );
    await expectDenied(reviewRequestItem(mallory, ReviewItemSchema.parse({ itemId: a.itemId, status: "ACCEPTED" })));
    await expectDenied(cancelDocumentRequest(mallory, a.requestId));
    await expectDenied(setDocumentVisibility(mallory, a.hiddenDocId, true));
    await expectDenied(deleteDocument(mallory, a.sharedDocId));
    await expectDenied(
      uploadDocument(mallory, UploadTargetSchema.parse({ clientId: a.clientId, categoryId: a.categoryId }), pdfFile()),
    );
  });

  it("can't see staff-only documents on their own job", async () => {
    expect((await listJobDocuments(mallory, a.id)).map((d) => d.id)).not.toContain(a.hiddenDocId);
    await expectDenied(issueDownloadUrl(mallory, a.hiddenDocId));
  });

  it("signatures, inbox and portal access management", async () => {
    await expectDenied(
      requestSignature(
        mallory,
        a.id,
        RequestSignatureSchema.parse({ documentId: a.sharedDocId, signerUserId: mallory.userId }),
      ),
    );
    await expectDenied(voidSignature(mallory, a.signatureId));
    await expectDenied(listSigners(mallory, a.id));
    await expectDenied(listInbox(mallory, { mine: false }));
    await expectDenied(listPortalAccess(mallory, a.clientId));
    await expectDenied(
      invitePortalUser(mallory, a.clientId, PortalInviteSchema.parse({ name: "x", email: "x@test.test" })),
    );
    await expectDenied(revokePortalAccess(mallory, a.clientId, mallory.userId));
  });

  it("another portal user of the same client can't sign on the signer's behalf", async () => {
    const spouse = await makePortalUser([a.clientId]);
    await expectDenied(openSigning(spouse, a.signatureId, "x"));
  });
});

describe("portal isolation — archived and revoked access", () => {
  it("archiving a client hides everything about it from the portal", async () => {
    const c = await makeWorld();
    await db.client.update({ where: { id: c.clientId }, data: { status: "ARCHIVED" } });
    await expectDenied(getMyJob(c.portal, c.id));
    await expectDenied(listJobRequests(c.portal, c.id));
    await expectDenied(issueDownloadUrl(c.portal, c.sharedDocId));
    await expectDenied(openThread(c.portal, c.threadId));
    await expectDenied(listClientDocuments(c.portal, c.clientId));
    expect(await listMyJobs(c.portal)).toEqual([]);
  });

  it("a user with no linked clients (access revoked) reaches nothing", async () => {
    const revoked: ClientContext = { ...mallory, clientIds: [] };
    await expectDenied(getMyJob(revoked, a.id));
    await expectDenied(issueDownloadUrl(revoked, a.sharedDocId));
    await expectDenied(openThread(revoked, a.threadId));
    expect(await listMyJobs(revoked)).toEqual([]);
    expect(await countUnreadThreads(revoked)).toBe(0);
  });

  it("forged or unknown IDs look the same as other clients' IDs", async () => {
    const other = await makeClient();
    await expectDenied(getMyClient(mallory, other.id));
    await expectDenied(issueDownloadUrl(mallory, "cl0000000000000000000000"));
  });
});
