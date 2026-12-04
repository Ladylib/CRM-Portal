import "server-only";
import { randomUUID } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import type { SignatureStatus } from "@/generated/prisma/enums";
import { recordActivity } from "@/features/activity/server/service";
import { recordAudit } from "@/features/audit/server/audit";
import { appLink, assertJobFeature, loadJob, notify, portalUsersFor } from "@/features/portal/server/access";
import { esignProvider, type EsignEvent } from "@/integrations/esign";
import { assertStaff, type AuthContext } from "@/server/authz/guards";
import { engagementScope } from "@/server/authz/scope";
import { db } from "@/server/db";
import { NotFoundError, ValidationError } from "@/server/errors";
import { objectStore } from "@/server/storage";
import type { RequestSignatureInput, SignInput } from "../schemas";
import { nextSignatureStatus } from "../status";

/** Staff: send a document on the job to one of the client's portal users for e-signature. */
export async function requestSignature(ctx: AuthContext, engagementId: string, input: RequestSignatureInput) {
  assertStaff(ctx);
  assertJobFeature(ctx, "write");
  const job = await loadJob(ctx, engagementId);
  if (job.status === "CLOSED") throw new ValidationError("This job is closed.");

  const doc = await db.document.findFirst({
    where: { id: input.documentId, clientId: job.clientId, deletedAt: null },
    select: { id: true, originalName: true, mimeType: true, storageKey: true, scanStatus: true },
  });
  if (!doc) throw new ValidationError("Choose a document from this client.", { documentId: ["Choose a document."] });
  if (doc.scanStatus !== "CLEAN") {
    throw new ValidationError("That document hasn't passed its virus check.", { documentId: ["Not checked yet."] });
  }
  const signer = (await portalUsersFor(job.clientId)).find((u) => u.id === input.signerUserId);
  if (!signer) {
    throw new ValidationError("Choose someone with portal access to this client.", {
      signerUserId: ["Choose a signer."],
    });
  }
  const open = await db.signatureRequest.count({
    where: { documentId: doc.id, signerUserId: signer.id, status: { in: ["DRAFT", "SENT", "VIEWED"] } },
  });
  if (open > 0) throw new ValidationError("That document is already waiting for this person's signature.");

  const provider = esignProvider();
  const created = await db.signatureRequest.create({
    data: {
      engagementId: job.id,
      documentId: doc.id,
      signerUserId: signer.id,
      provider: provider.name,
      createdById: ctx.userId,
    },
    select: { id: true },
  });
  const { providerRef } = await provider.send({
    reference: created.id,
    subject: `Please sign: ${doc.originalName}`,
    document: { bytes: await objectStore().get(doc.storageKey), filename: doc.originalName, mimeType: doc.mimeType },
    signer: { name: signer.name, email: signer.email },
  });

  await db.$transaction(async (tx) => {
    await tx.signatureRequest.update({
      where: { id: created.id },
      data: { providerRef, status: "SENT", sentAt: new Date() },
    });
    // The signer must be able to read what they sign.
    await tx.document.update({ where: { id: doc.id }, data: { visibleToClient: true } });
    await recordActivity(
      {
        clientId: job.clientId,
        engagementId: job.id,
        actorId: ctx.userId,
        type: "signature.requested",
        summary: `Signature requested from ${signer.name}`,
        metadata: { signatureRequestId: created.id },
      },
      tx,
    );
    await recordAudit(
      {
        action: "signature.request",
        actorId: ctx.userId,
        actorRole: ctx.role,
        entityType: "SignatureRequest",
        entityId: created.id,
        clientId: job.clientId,
        metadata: { provider: provider.name },
      },
      { tx },
    );
  });

  await notify(
    [signer.email],
    "A document is ready for your signature",
    `Your accountant has sent you a document to sign. Sign in to your client portal to review and sign it:\n\n${appLink(`/portal/jobs/${job.id}`)}`,
  );
  return created;
}

const signatureSelect = {
  id: true,
  status: true,
  provider: true,
  sentAt: true,
  signedAt: true,
  createdAt: true,
  signerUserId: true,
  signer: { select: { name: true } },
  createdBy: { select: { name: true } },
  document: { select: { id: true, originalName: true, scanStatus: true } },
} as const;

export async function listJobSignatures(ctx: AuthContext, engagementId: string) {
  assertJobFeature(ctx, "read");
  await loadJob(ctx, engagementId);
  return db.signatureRequest.findMany({
    where: { engagementId, ...(ctx.kind === "client" ? { status: { not: "DRAFT" } } : {}) },
    orderBy: { createdAt: "desc" },
    select: signatureSelect,
  });
}

/** Signature requests still waiting for this portal user (portal home). */
export async function listMyPendingSignatures(ctx: AuthContext) {
  if (ctx.kind !== "client") return [];
  return db.signatureRequest.findMany({
    where: { signerUserId: ctx.userId, status: { in: ["SENT", "VIEWED"] }, engagement: engagementScope(ctx) },
    orderBy: { sentAt: "asc" },
    select: { ...signatureSelect, engagement: { select: { id: true, name: true } } },
  });
}

/** A signature request the signer may act on. Anyone else gets NotFound. */
async function loadForSigner(ctx: AuthContext, signatureRequestId: string) {
  if (ctx.kind !== "client") throw new NotFoundError("Signature request");
  const req = await db.signatureRequest.findFirst({
    where: { id: signatureRequestId, signerUserId: ctx.userId, engagement: engagementScope(ctx) },
    select: { ...signatureSelect, engagementId: true, providerRef: true },
  });
  if (!req) throw new NotFoundError("Signature request");
  return req;
}

/** The portal signing page: the request plus where to sign. Opening it reports "viewed". */
export async function openSigning(ctx: AuthContext, signatureRequestId: string, returnUrl: string) {
  const req = await loadForSigner(ctx, signatureRequestId);
  const provider = esignProvider();
  if (req.status === "SENT" && provider.embeddedSigning && req.providerRef) {
    await applyEsignEvents(provider.name, [
      { eventId: `local_${randomUUID()}`, providerRef: req.providerRef, type: "VIEWED", occurredAt: new Date() },
    ]);
  }
  const signingUrl =
    !provider.embeddedSigning && req.providerRef ? await provider.signingUrl(req.providerRef, returnUrl) : null;
  return {
    ...req,
    status: req.status === "SENT" && provider.embeddedSigning ? ("VIEWED" as const) : req.status,
    embedded: provider.embeddedSigning,
    signingUrl,
  };
}

/**
 * Embedded (stub) signing: the signer confirms on our portal page. Goes through the same event
 * path as provider webhooks, so status rules and auditing are identical.
 */
export async function signEmbedded(ctx: AuthContext, signatureRequestId: string, input: SignInput) {
  const req = await loadForSigner(ctx, signatureRequestId);
  const provider = esignProvider();
  if (!provider.embeddedSigning || !req.providerRef) throw new ValidationError("Sign this document with the provider.");
  if (req.status !== "SENT" && req.status !== "VIEWED")
    throw new ValidationError("This request can no longer be signed.");
  if (input.typedName.toLocaleLowerCase() !== ctx.name.trim().toLocaleLowerCase()) {
    throw new ValidationError("Type your full name exactly as shown.", {
      typedName: ["Type your full name as shown."],
    });
  }
  await applyEsignEvents(
    provider.name,
    [{ eventId: `local_${randomUUID()}`, providerRef: req.providerRef, type: input.decision, occurredAt: new Date() }],
    { actorId: ctx.userId, actorRole: ctx.role },
  );
  return { engagementId: req.engagementId };
}

/** Staff: withdraw a request that hasn't been signed. */
export async function voidSignature(ctx: AuthContext, signatureRequestId: string) {
  assertStaff(ctx);
  assertJobFeature(ctx, "write");
  const req = await db.signatureRequest.findUnique({
    where: { id: signatureRequestId },
    select: { id: true, status: true, provider: true, providerRef: true, engagementId: true },
  });
  if (!req) throw new NotFoundError("Signature request");
  await loadJob(ctx, req.engagementId);
  if (!nextSignatureStatus(req.status, "VOIDED")) throw new ValidationError("This request can't be withdrawn now.");
  const provider = esignProvider();
  if (req.providerRef && req.provider === provider.name) await provider.void(req.providerRef);
  await applyEsignEvents(
    req.provider,
    [
      {
        eventId: `local_${randomUUID()}`,
        providerRef: req.providerRef ?? `none_${req.id}`,
        type: "VOIDED",
        occurredAt: new Date(),
      },
    ],
    { actorId: ctx.userId, actorRole: ctx.role, signatureRequestId: req.id },
  );
  return { engagementId: req.engagementId };
}

/**
 * Applies provider events (webhook deliveries or local actions). Idempotent: each event ID is
 * recorded once in WebhookEvent, so redelivered webhooks change nothing. Status only moves
 * forward (see nextSignatureStatus); out-of-order or stale events are recorded and ignored.
 */
export async function applyEsignEvents(
  provider: string,
  events: EsignEvent[],
  actor: { actorId?: string; actorRole?: AuthContext["role"]; signatureRequestId?: string } = {},
) {
  let applied = 0;
  for (const event of events) {
    try {
      await db.$transaction(async (tx) => {
        const delivery = await tx.webhookEvent.create({
          data: {
            provider,
            externalId: event.eventId,
            type: event.type,
            // Only non-sensitive identifiers are stored.
            payload: { providerRef: event.providerRef, type: event.type, occurredAt: event.occurredAt.toISOString() },
          },
          select: { id: true },
        });
        const req = await tx.signatureRequest.findFirst({
          where: actor.signatureRequestId
            ? { id: actor.signatureRequestId }
            : { provider, providerRef: event.providerRef },
          select: {
            id: true,
            status: true,
            engagementId: true,
            engagement: { select: { clientId: true } },
            signer: { select: { name: true } },
          },
        });
        const to = req ? nextSignatureStatus(req.status, event.type) : null;
        if (req && to) {
          const moved = await tx.signatureRequest.updateMany({
            where: { id: req.id, status: req.status }, // compare-and-set
            data: { status: to, ...(to === "SIGNED" ? { signedAt: event.occurredAt } : {}) },
          });
          if (moved.count === 1) {
            applied++;
            await recordAudit(
              {
                action: `signature.${to.toLowerCase()}`,
                actorId: actor.actorId ?? null,
                actorRole: actor.actorRole ?? null,
                entityType: "SignatureRequest",
                entityId: req.id,
                clientId: req.engagement.clientId,
                metadata: { provider, from: req.status },
              },
              { tx },
            );
            if (to === "SIGNED" || to === "DECLINED") {
              await recordActivity(
                {
                  clientId: req.engagement.clientId,
                  engagementId: req.engagementId,
                  actorId: actor.actorId ?? null,
                  type: `signature.${to.toLowerCase()}`,
                  summary: `${req.signer.name} ${to === "SIGNED" ? "signed" : "declined to sign"} a document`,
                  metadata: { signatureRequestId: req.id },
                },
                tx,
              );
            }
          }
        }
        await tx.webhookEvent.update({ where: { id: delivery.id }, data: { processedAt: new Date() } });
      });
    } catch (err) {
      // Already processed: a redelivery. Anything else is a real failure.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") continue;
      throw err;
    }
  }
  return { applied };
}

/** Portal users who can be asked to sign for this job's client (staff form). */
export async function listSigners(ctx: AuthContext, engagementId: string) {
  assertStaff(ctx);
  assertJobFeature(ctx, "read");
  const job = await loadJob(ctx, engagementId);
  return portalUsersFor(job.clientId);
}

export type { SignatureStatus };
