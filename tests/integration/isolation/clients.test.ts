/**
 * Client isolation: a portal (CLIENT-role) user must never read or change another client's
 * data — nor use staff-only APIs on their own. Add a case here for every new client-readable
 * entity or service function (see CLAUDE.md).
 */
import { describe, expect, it } from "vitest";
import { listClientActivity } from "@/features/activity/server/service";
import {
  createClient,
  findClientIdByTaxId,
  getClientFormOptions,
  getClientProfile,
  listClients,
  revealTaxId,
  setClientArchived,
  updateClient,
  updateClientContact,
} from "@/features/clients/server/service";
import { ClientInputSchema } from "@/features/clients/schemas";
import { addNote, listNotes } from "@/features/notes/server/service";
import { listMyClients } from "@/features/portal/server/service";
import {
  addRelationship,
  listRelationshipCandidates,
  listRelationships,
} from "@/features/relationships/server/service";
import { addTagToClient, listTags } from "@/features/tags/server/service";
import { ForbiddenError, NotFoundError } from "@/server/errors";
import { clientScope } from "@/server/authz/scope";
import { db } from "@/server/db";
import { gbJurisdictionId, makeClient, makePortalUser } from "../helpers";

/** Denied means Forbidden (role) or NotFound (record) — never data. */
async function expectDenied(p: Promise<unknown>) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, "operation should have been denied").not.toBeNull();
  expect(err instanceof ForbiddenError || err instanceof NotFoundError, `unexpected error: ${String(err)}`).toBe(true);
}

describe("portal isolation — clients", () => {
  it("listMyClients returns only linked, non-archived clients", async () => {
    const mine = await makeClient();
    const mineArchived = await makeClient({ status: "ARCHIVED" });
    const other = await makeClient();
    const ctx = await makePortalUser([mine.id, mineArchived.id]);

    const ids = (await listMyClients(ctx)).map((c) => c.id);
    expect(ids).toEqual([mine.id]);
    expect(ids).not.toContain(other.id);
  });

  it("clientScope restricts any client query to linked IDs", async () => {
    const mine = await makeClient();
    await makeClient();
    const ctx = await makePortalUser([mine.id]);
    const visible = await db.client.findMany({ where: clientScope(ctx), select: { id: true } });
    expect(visible.map((c) => c.id)).toEqual([mine.id]);
  });

  it("a portal user with no links sees nothing", async () => {
    await makeClient();
    const ctx = await makePortalUser([]);
    expect(await listMyClients(ctx)).toEqual([]);
  });

  it("denies every staff client API — for other clients AND the user's own", async () => {
    const mine = await makeClient();
    const other = await makeClient({ type: "INDIVIDUAL" });
    const ctx = await makePortalUser([mine.id]);
    const input = ClientInputSchema.parse({
      type: "INDIVIDUAL",
      firstName: "X",
      lastName: "Y",
      jurisdictionId: await gbJurisdictionId(),
    });
    const contact = { email: "hacker@example.test" } as Parameters<typeof updateClientContact>[2];

    for (const target of [mine.id, other.id]) {
      await expectDenied(getClientProfile(ctx, target));
      await expectDenied(revealTaxId(ctx, target));
      await expectDenied(updateClient(ctx, target, input));
      await expectDenied(updateClientContact(ctx, target, contact));
      await expectDenied(setClientArchived(ctx, target, true));
      await expectDenied(listRelationships(ctx, target));
      await expectDenied(listRelationshipCandidates(ctx, target));
      await expectDenied(
        addRelationship(ctx, { fromClientId: target, toClientId: other.id, type: "SPOUSE", notes: undefined }),
      );
      await expectDenied(listNotes(ctx, target));
      await expectDenied(addNote(ctx, target, "x"));
      await expectDenied(addTagToClient(ctx, target, "x"));
      await expectDenied(listClientActivity(ctx, target));
    }
    await expectDenied(listClients(ctx, { q: undefined, page: 1 }));
    await expectDenied(createClient(ctx, input));
    await expectDenied(findClientIdByTaxId(ctx, "1234567890"));
    await expectDenied(getClientFormOptions(ctx));
    await expectDenied(listTags(ctx));

    // Nothing was changed by any of the attempts
    const otherAfter = await db.client.findUniqueOrThrow({ where: { id: other.id } });
    expect(otherAfter.email).toBeNull();
    expect(otherAfter.status).toBe("ACTIVE");
    expect(await db.note.count({ where: { clientId: { in: [mine.id, other.id] } } })).toBe(0);
  });
});

describe("portal isolation — jobs and deadlines (staff-only until the Phase 4 portal)", () => {
  it("denies every job, deadline and extension API, including on the user's own client", async () => {
    const { CreateEngagementSchema } = await import("@/features/engagements/schemas");
    const jobs = await import("@/features/engagements/server/service");
    const deadlines = await import("@/features/deadlines/server/service");
    const { gbFormTypeId, makeStaff } = await import("../helpers");

    const mine = await makeClient();
    const staff = await makeStaff();
    const { id: engagementId } = await jobs.createEngagement(
      staff,
      CreateEngagementSchema.parse({ clientId: mine.id, formTypeId: await gbFormTypeId("SA100"), taxYear: "2026" }),
    );
    const deadlineId = (await db.deadline.findFirstOrThrow({ where: { engagementId } })).id;
    const ctx = await makePortalUser([mine.id]);

    await expectDenied(jobs.getEngagement(ctx, engagementId));
    await expectDenied(jobs.listEngagements(ctx, { q: undefined, includeClosed: true, page: 1 }));
    await expectDenied(jobs.getBoard(ctx));
    await expectDenied(jobs.listClientEngagements(ctx, mine.id));
    await expectDenied(jobs.getNewEngagementOptions(ctx, mine.id));
    await expectDenied(jobs.listAssignableStaff(ctx));
    await expectDenied(jobs.listClientChoices(ctx));
    await expectDenied(jobs.listFormTypes(ctx));
    await expectDenied(
      jobs.createEngagement(
        ctx,
        CreateEngagementSchema.parse({ clientId: mine.id, formTypeId: await gbFormTypeId("SA100"), taxYear: "2027" }),
      ),
    );
    await expectDenied(
      jobs.updateEngagement(ctx, engagementId, { name: "x", periodStart: new Date(), periodEnd: new Date() }),
    );
    await expectDenied(
      jobs.changeEngagementStatus(ctx, {
        engagementId,
        to: "IN_PREPARATION",
        from: undefined,
        comment: undefined,
        filingReference: undefined,
      }),
    );
    await expectDenied(deadlines.listDeadlines(ctx, { view: "list", range: "open" }));
    await expectDenied(deadlines.getDashboard(ctx));
    await expectDenied(deadlines.setDeadlineStatus(ctx, deadlineId, "COMPLETED"));
    await expectDenied(
      deadlines.addManualDeadline(ctx, { engagementId, name: "x", kind: "OTHER", dueDate: new Date() }),
    );
    await expectDenied(
      deadlines.saveExtension(
        ctx,
        { deadlineId },
        { status: "PLANNED", newDueDate: undefined, reference: undefined, notes: undefined },
      ),
    );

    const after = await db.engagement.findUniqueOrThrow({ where: { id: engagementId }, include: { deadlines: true } });
    expect(after.status).toBe("AWAITING_DOCUMENTS");
    expect(after.deadlines.every((d) => d.status === "OPEN")).toBe(true);
  });
});
