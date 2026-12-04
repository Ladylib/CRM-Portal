import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { POST as esignWebhook } from "@/app/api/webhooks/esign/[provider]/route";
import { UploadTargetSchema } from "@/features/documents/schemas";
import { uploadDocument } from "@/features/documents/server/service";
import { NewThreadSchema, ReplySchema } from "@/features/messages/schemas";
import {
  countUnreadThreads,
  listInbox,
  listJobThreads,
  openThread,
  reply,
  startThread,
} from "@/features/messages/server/service";
import { PortalInviteSchema } from "@/features/portal/schemas";
import { invitePortalUser, listPortalAccess, revokePortalAccess } from "@/features/portal/server/users";
import { RequestSignatureSchema, SignSchema } from "@/features/signatures/schemas";
import {
  applyEsignEvents,
  listJobSignatures,
  listMyPendingSignatures,
  openSigning,
  requestSignature,
  signEmbedded,
  voidSignature,
} from "@/features/signatures/server/service";
import { nextSignatureStatus } from "@/features/signatures/status";
import { esignProvider } from "@/integrations/esign";
import type { StubEsignProvider } from "@/integrations/esign/stub";
import { EICAR_TEST_STRING } from "@/integrations/virus-scan/stub";
import { db } from "@/server/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { categoryId, makeJob, makePortalUser, makeStaff, makeUser, pdfFile } from "./helpers";

describe("messaging", () => {
  it("threads per job with per-user unread state", async () => {
    const job = await makeJob();
    const portal = await makePortalUser([job.clientId]);
    const thread = await startThread(
      portal,
      job.id,
      NewThreadSchema.parse({ subject: "Question about my P60", body: "Which P60 do you need?" }),
    );

    // The author has read it; staff haven't.
    expect(await countUnreadThreads(portal)).toBe(0);
    expect(await listJobThreads(job.staff, job.id)).toMatchObject([
      { id: thread.id, subject: "Question about my P60", unread: true, messageCount: 1 },
    ]);
    expect((await listInbox(job.staff, { mine: true })).find((t) => t.id === thread.id)).toMatchObject({
      unread: true,
    });

    const opened = await openThread(job.staff, thread.id);
    expect(opened.messages.map((m) => m.body)).toEqual(["Which P60 do you need?"]);
    expect((await listJobThreads(job.staff, job.id))[0]!.unread).toBe(false);

    await reply(job.staff, thread.id, ReplySchema.parse({ body: "The one for 2025/26, please." }));
    expect(await countUnreadThreads(portal)).toBe(1);
    const seen = await openThread(portal, thread.id);
    expect(seen.messages.map((m) => [m.author.role, m.body])).toEqual([
      ["CLIENT", "Which P60 do you need?"],
      ["PREPARER", "The one for 2025/26, please."],
    ]);
    expect(await countUnreadThreads(portal)).toBe(0);

    const audits = await db.auditLog.findMany({
      where: { action: { startsWith: "message." }, clientId: job.clientId },
    });
    expect(audits.map((a) => a.action).sort()).toEqual(["message.post", "message.thread.create"]);
    // Message text never goes into the audit log
    expect(JSON.stringify(audits.map((a) => a.metadata))).not.toContain("2025/26");
  });

  it("admins can't read or post messages", async () => {
    const job = await makeJob();
    const admin = await makeStaff("ADMIN");
    await expect(listJobThreads(admin, job.id)).rejects.toThrow(ForbiddenError);
    await expect(startThread(admin, job.id, NewThreadSchema.parse({ subject: "Hi", body: "Hello" }))).rejects.toThrow(
      ForbiddenError,
    );
  });

  it("rejects empty and oversized messages at the schema", () => {
    expect(ReplySchema.safeParse({ body: "   " }).success).toBe(false);
    expect(ReplySchema.safeParse({ body: "x".repeat(5001) }).success).toBe(false);
  });
});

async function documentForSigning(job: Awaited<ReturnType<typeof makeJob>>, extra = "") {
  const up = await uploadDocument(
    job.staff,
    UploadTargetSchema.parse({ engagementId: job.id, categoryId: await categoryId("SIGNED") }),
    pdfFile("SA100 2025-26 for approval.pdf", extra),
  );
  return up.id;
}

async function sentRequest() {
  const job = await makeJob();
  const portal = await makePortalUser([job.clientId]);
  const documentId = await documentForSigning(job);
  const { id } = await requestSignature(
    job.staff,
    job.id,
    RequestSignatureSchema.parse({ documentId, signerUserId: portal.userId }),
  );
  return { job, portal, documentId, id };
}

const signInput = (typedName: string, decision = "SIGNED") =>
  SignSchema.parse({ decision, typedName, agree: decision === "SIGNED" ? "on" : undefined });

describe("e-signature", () => {
  it("status only moves forward", () => {
    expect(nextSignatureStatus("SENT", "VIEWED")).toBe("VIEWED");
    expect(nextSignatureStatus("VIEWED", "SIGNED")).toBe("SIGNED");
    expect(nextSignatureStatus("SENT", "SIGNED")).toBe("SIGNED");
    expect(nextSignatureStatus("SIGNED", "VIEWED")).toBeNull();
    expect(nextSignatureStatus("SIGNED", "VOIDED")).toBeNull();
    expect(nextSignatureStatus("VIEWED", "SENT")).toBeNull();
  });

  it("send → viewed → signed, storing the signed time; the document becomes visible to the signer", async () => {
    const { job, portal, documentId, id } = await sentRequest();
    const doc = await db.document.findUniqueOrThrow({ where: { id: documentId } });
    expect(doc.visibleToClient).toBe(true);
    const sent = await db.signatureRequest.findUniqueOrThrow({ where: { id } });
    expect(sent).toMatchObject({ status: "SENT", provider: "stub", providerRef: expect.stringMatching(/^stub_/) });
    expect(sent.sentAt).toBeInstanceOf(Date);
    expect((await listMyPendingSignatures(portal)).map((s) => s.id)).toContain(id);

    const page = await openSigning(portal, id, "http://localhost/portal");
    expect(page).toMatchObject({ status: "VIEWED", embedded: true });
    await expect(signEmbedded(portal, id, signInput("Someone Else"))).rejects.toThrow("Type your full name");

    const before = Date.now();
    await signEmbedded(portal, id, signInput(portal.name));
    const signed = await db.signatureRequest.findUniqueOrThrow({ where: { id } });
    expect(signed.status).toBe("SIGNED");
    expect(signed.signedAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect((await listJobSignatures(job.staff, job.id))[0]).toMatchObject({ id, status: "SIGNED" });
    expect((await listMyPendingSignatures(portal)).map((s) => s.id)).not.toContain(id);

    const actions = (await db.auditLog.findMany({ where: { entityId: id }, orderBy: { occurredAt: "asc" } })).map(
      (a) => a.action,
    );
    expect(actions).toEqual(["signature.request", "signature.viewed", "signature.signed"]);

    // Can't sign twice, or withdraw once signed
    await expect(signEmbedded(portal, id, signInput(portal.name))).rejects.toThrow(ValidationError);
    await expect(voidSignature(job.staff, id)).rejects.toThrow(ValidationError);
  });

  it("only the named signer can open or sign", async () => {
    const { job, id } = await sentRequest();
    const sameClient = await makePortalUser([job.clientId]);
    await expect(openSigning(sameClient, id, "x")).rejects.toThrow(NotFoundError);
    await expect(signEmbedded(sameClient, id, signInput(sameClient.name))).rejects.toThrow(NotFoundError);
    await expect(openSigning(job.staff, id, "x")).rejects.toThrow(NotFoundError);
  });

  it("validates the document and the signer", async () => {
    const job = await makeJob();
    const portal = await makePortalUser([job.clientId]);
    const stranger = await makePortalUser([(await makeJob()).clientId]);
    const documentId = await documentForSigning(job);
    const otherDoc = await documentForSigning(await makeJob());
    const infected = await documentForSigning(job, EICAR_TEST_STRING);
    const send = (d: string, s: string) =>
      requestSignature(job.staff, job.id, RequestSignatureSchema.parse({ documentId: d, signerUserId: s }));

    await expect(send(documentId, stranger.userId)).rejects.toThrow("portal access");
    await expect(send(otherDoc, portal.userId)).rejects.toThrow("from this client");
    await expect(send(infected, portal.userId)).rejects.toThrow("virus check");
    await send(documentId, portal.userId);
    await expect(send(documentId, portal.userId)).rejects.toThrow("already waiting");
  });

  it("staff can withdraw before signing; declining is recorded", async () => {
    const a = await sentRequest();
    await voidSignature(a.job.staff, a.id);
    expect((await db.signatureRequest.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("VOIDED");
    await expect(signEmbedded(a.portal, a.id, signInput(a.portal.name))).rejects.toThrow(ValidationError);

    const b = await sentRequest();
    await signEmbedded(b.portal, b.id, signInput(b.portal.name, "DECLINED"));
    expect(await db.signatureRequest.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({
      status: "DECLINED",
      signedAt: null,
    });
  });

  it("applies provider events idempotently", async () => {
    const { id } = await sentRequest();
    const { providerRef } = await db.signatureRequest.findUniqueOrThrow({ where: { id } });
    const event = {
      eventId: `evt_${randomUUID()}`,
      providerRef: providerRef!,
      type: "SIGNED" as const,
      occurredAt: new Date("2026-12-03T09:30:00Z"),
    };
    expect(await applyEsignEvents("stub", [event])).toEqual({ applied: 1 });
    expect(await applyEsignEvents("stub", [event])).toEqual({ applied: 0 });
    // A late "viewed" can't move it backwards
    expect(await applyEsignEvents("stub", [{ ...event, eventId: `evt_${randomUUID()}`, type: "VIEWED" }])).toEqual({
      applied: 0,
    });
    const r = await db.signatureRequest.findUniqueOrThrow({ where: { id } });
    expect(r).toMatchObject({ status: "SIGNED", signedAt: new Date("2026-12-03T09:30:00Z") });
    expect(await db.webhookEvent.count({ where: { provider: "stub", externalId: event.eventId } })).toBe(1);
  });
});

describe("e-signature webhook route", () => {
  const stub = () => esignProvider() as StubEsignProvider;
  const call = (provider: string, body: string, headers: Record<string, string>) =>
    esignWebhook(
      new NextRequest(`http://localhost/api/webhooks/esign/${provider}`, { method: "POST", body, headers }),
      {
        params: Promise.resolve({ provider }),
      },
    );

  it("accepts signed deliveries, ignores redeliveries and rejects forgeries", async () => {
    const { id } = await sentRequest();
    const { providerRef } = await db.signatureRequest.findUniqueOrThrow({ where: { id } });
    const event = {
      eventId: `evt_${randomUUID()}`,
      providerRef: providerRef!,
      type: "SIGNED" as const,
      occurredAt: new Date(),
    };
    const { body, headers } = stub().webhook([event]);

    const forged = await call("stub", body, { ...headers, "x-stub-signature": "sha256=deadbeef" });
    expect(forged.status).toBe(401);
    expect((await db.signatureRequest.findUniqueOrThrow({ where: { id } })).status).toBe("SENT");

    expect((await call("docusign", body, headers)).status).toBe(404);

    const ok = await call("stub", body, headers);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ received: 1, applied: 1 });
    expect((await db.signatureRequest.findUniqueOrThrow({ where: { id } })).status).toBe("SIGNED");

    const again = await call("stub", body, headers);
    expect(await again.json()).toEqual({ received: 1, applied: 0 });
  });
});

describe("portal access", () => {
  it("invites a new person, links an existing portal user, and revokes", async () => {
    const job = await makeJob();
    const email = `invitee-${randomUUID()}@test.test`;
    const first = await invitePortalUser(
      job.staff,
      job.clientId,
      PortalInviteSchema.parse({ name: "Ann Client", email: email.toUpperCase() }),
    );
    expect(first.invited).toBe(true);
    const user = await db.user.findUniqueOrThrow({ where: { email } });
    expect(user).toMatchObject({ role: "CLIENT", passwordHash: null });
    expect(await db.authToken.count({ where: { userId: user.id, type: "INVITE", usedAt: null } })).toBe(1);
    expect(await listPortalAccess(job.staff, job.clientId)).toMatchObject([{ id: user.id, invitePending: true }]);

    await expect(
      invitePortalUser(job.staff, job.clientId, PortalInviteSchema.parse({ name: "Ann", email })),
    ).rejects.toThrow(ConflictError);

    // Same login for a second client (e.g. their company)
    const company = await makeJob();
    await db.user.update({ where: { id: user.id }, data: { passwordHash: "set" } });
    const second = await invitePortalUser(
      company.staff,
      company.clientId,
      PortalInviteSchema.parse({ name: "Ann", email }),
    );
    expect(second).toEqual({ userId: user.id, invited: false });

    await revokePortalAccess(job.staff, job.clientId, user.id);
    expect(await listPortalAccess(job.staff, job.clientId)).toEqual([]);
    expect(await db.clientPortalAccess.count({ where: { userId: user.id } })).toBe(1);
    expect(
      (await db.auditLog.findMany({ where: { entityId: user.id, action: { startsWith: "portal." } } }))
        .map((a) => a.action)
        .sort(),
    ).toEqual(["portal.access.grant", "portal.access.grant", "portal.access.revoke"]);
  });

  it("never links staff accounts and denies clients", async () => {
    const job = await makeJob();
    const staffUser = await makeUser({ role: "PREPARER" });
    await expect(
      invitePortalUser(job.staff, job.clientId, PortalInviteSchema.parse({ name: "Staff", email: staffUser.email })),
    ).rejects.toThrow("staff account");
    const portal = await makePortalUser([job.clientId]);
    await expect(listPortalAccess(portal, job.clientId)).rejects.toThrow(ForbiddenError);
    await expect(
      invitePortalUser(portal, job.clientId, PortalInviteSchema.parse({ name: "Friend", email: "f@test.test" })),
    ).rejects.toThrow(ForbiddenError);
  });
});
