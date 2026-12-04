import { describe, expect, it } from "vitest";
import { CreateEngagementSchema } from "@/features/engagements/schemas";
import {
  changeEngagementStatus,
  createEngagement,
  getBoard,
  getEngagement,
  listEngagements,
  updateEngagement,
} from "@/features/engagements/server/service";
import { listClientActivity } from "@/features/activity/server/service";
import type { EngagementStatus } from "@/generated/prisma/enums";
import { toIsoDate } from "@/lib/dates";
import type { StaffContext } from "@/server/authz/guards";
import { db } from "@/server/db";
import { ConflictError, ForbiddenError, ValidationError } from "@/server/errors";
import { gbFormTypeId, makeClient, makeStaff, uniq } from "./helpers";

async function newJob(ctx: StaffContext, overrides: Record<string, unknown> & { clientId?: string } = {}) {
  const clientId = overrides.clientId ?? (await makeClient({ type: "INDIVIDUAL" })).id;
  const input = CreateEngagementSchema.parse({
    clientId,
    formTypeId: await gbFormTypeId("SA100"),
    taxYear: "2026",
    ...overrides,
  });
  const { id } = await createEngagement(ctx, input);
  return getEngagement(ctx, id);
}

const move = (ctx: StaffContext, engagementId: string, to: EngagementStatus, extra: Record<string, string> = {}) =>
  changeEngagementStatus(ctx, {
    engagementId,
    to,
    comment: undefined,
    filingReference: undefined,
    from: undefined,
    ...extra,
  });

describe("createEngagement", () => {
  it("derives the period and name from the form's basis and generates deadlines from the rules", async () => {
    const ctx = await makeStaff("PREPARER");
    const e = await newJob(ctx);
    expect(e.name).toBe("SA100 2025/26");
    expect([toIsoDate(e.periodStart), toIsoDate(e.periodEnd)]).toEqual(["2025-04-06", "2026-04-05"]);
    expect(e.deadlines.map((d) => [d.name, toIsoDate(d.dueDate)])).toEqual([
      ["First payment on account", "2026-01-31"],
      ["Second payment on account", "2026-07-31"],
      ["Balancing payment due", "2027-01-31"],
      ["Online return due", "2027-01-31"],
    ]);
    expect(
      e.deadlines.every(
        (d) => d.status === "OPEN" && !d.isManual && d.originalDueDate.getTime() === d.dueDate.getTime(),
      ),
    ).toBe(true);
    expect(e.status).toBe("AWAITING_DOCUMENTS");
    expect(e.statusChanges).toMatchObject([{ fromStatus: null, toStatus: "AWAITING_DOCUMENTS" }]);
    expect((await listClientActivity(ctx, e.clientId)).map((a) => a.type)).toContain("engagement.created");
    expect(await db.auditLog.count({ where: { action: "engagement.create", entityId: e.id } })).toBe(1);
  });

  it("uses the client's year end for accounting-period forms", async () => {
    const ctx = await makeStaff();
    const company = await makeClient({ type: "COMPANY", fiscalYearEnd: { month: 6, day: 30 } });
    const e = await newJob(ctx, { clientId: company.id, formTypeId: await gbFormTypeId("CT600") });
    expect([toIsoDate(e.periodStart), toIsoDate(e.periodEnd)]).toEqual(["2025-07-01", "2026-06-30"]);
    expect(Object.fromEntries(e.deadlines.map((d) => [d.kind, toIsoDate(d.dueDate)]))).toEqual({
      PAYMENT: "2027-04-01",
      FILING: "2027-06-30",
    });
  });

  it("needs an explicit period when the client has no year end, ending in the job's year", async () => {
    const ctx = await makeStaff();
    const company = await makeClient({ type: "COMPANY" });
    const formTypeId = await gbFormTypeId("CT600");
    await expect(newJob(ctx, { clientId: company.id, formTypeId })).rejects.toMatchObject({
      fieldErrors: { periodEnd: [expect.stringContaining("no year end")] },
    });
    await expect(
      newJob(ctx, { clientId: company.id, formTypeId, periodStart: "2025-01-01", periodEnd: "2025-12-31" }),
    ).rejects.toMatchObject({ fieldErrors: { periodEnd: [expect.stringContaining("must end in 2026")] } });
    await expect(newJob(ctx, { clientId: company.id, formTypeId, periodStart: "2026-01-01" })).rejects.toMatchObject({
      fieldErrors: { periodStart: [expect.stringContaining("both")] },
    });

    const e = await newJob(ctx, {
      clientId: company.id,
      formTypeId,
      periodStart: "2025-10-01",
      periodEnd: "2026-09-30",
    });
    expect(e.name).toBe("CT600 2025/26");
    expect(
      e.deadlines
        .find((d) => d.kind === "FILING")!
        .dueDate.toISOString()
        .slice(0, 10),
    ).toBe("2027-09-30");
  });

  it("rejects forms for the wrong client type, duplicates, archived clients and bad assignees", async () => {
    const ctx = await makeStaff();
    const person = await makeClient({ type: "INDIVIDUAL" });
    await expect(newJob(ctx, { clientId: person.id, formTypeId: await gbFormTypeId("CT600") })).rejects.toMatchObject({
      fieldErrors: { formTypeId: [expect.any(String)] },
    });

    await newJob(ctx, { clientId: person.id });
    await expect(newJob(ctx, { clientId: person.id })).rejects.toMatchObject({
      fieldErrors: { taxYear: [expect.stringContaining("already has")] },
    });

    const archived = await makeClient({ status: "ARCHIVED" });
    await expect(newJob(ctx, { clientId: archived.id })).rejects.toThrow(/Restore/);

    const admin = await makeStaff("ADMIN");
    await expect(newJob(ctx, { preparerId: admin.userId })).rejects.toMatchObject({
      fieldErrors: { preparerId: [expect.any(String)] },
    });
    await expect(newJob(ctx, { preparerId: ctx.userId, reviewerId: ctx.userId })).rejects.toMatchObject({
      fieldErrors: { reviewerId: [expect.stringContaining("other than the preparer")] },
    });
  });

  it("reports a concurrent duplicate create as a validation error, not a crash", async () => {
    const ctx = await makeStaff();
    const person = await makeClient();
    const results = await Promise.allSettled([
      newJob(ctx, { clientId: person.id }),
      newJob(ctx, { clientId: person.id }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(ValidationError);
  });
});

describe("status pipeline and sign-off", () => {
  it("runs the full lifecycle with preparer and (different) reviewer sign-off", async () => {
    const preparer = await makeStaff("PREPARER", "Prep");
    const reviewer = await makeStaff("PARTNER", "Rev");
    const e = await newJob(preparer);

    await move(preparer, e.id, "IN_PREPARATION");
    await expect(move(preparer, e.id, "READY_TO_SIGN")).rejects.toThrow(ValidationError); // can't skip
    await move(preparer, e.id, "IN_REVIEW");
    let now = await getEngagement(preparer, e.id);
    expect(now.preparedById).toBe(preparer.userId);
    expect(now.preparedAt).not.toBeNull();

    await expect(move(preparer, e.id, "READY_TO_SIGN")).rejects.toThrow(/someone else/);
    await move(reviewer, e.id, "READY_TO_SIGN");
    now = await getEngagement(preparer, e.id);
    expect(now.reviewedById).toBe(reviewer.userId);

    await move(reviewer, e.id, "FILED", { filingReference: "IRMARK-123" });
    now = await getEngagement(preparer, e.id);
    expect(now.filedAt).not.toBeNull();
    expect(now.filingReference).toBe("IRMARK-123");
    // Filing deadlines are completed by filing; payments are not
    expect(now.deadlines.filter((d) => d.kind === "FILING").every((d) => d.status === "COMPLETED")).toBe(true);
    expect(now.deadlines.filter((d) => d.kind === "PAYMENT").every((d) => d.status === "OPEN")).toBe(true);

    await expect(move(reviewer, e.id, "READY_TO_SIGN")).rejects.toThrow(/filed return/);
    await move(reviewer, e.id, "CLOSED");
    await move(reviewer, e.id, "FILED"); // reopen
    expect((await getEngagement(preparer, e.id)).closedAt).toBeNull();

    const history = (await getEngagement(preparer, e.id)).statusChanges.map((c) => c.toStatus).reverse();
    expect(history).toEqual([
      "AWAITING_DOCUMENTS",
      "IN_PREPARATION",
      "IN_REVIEW",
      "READY_TO_SIGN",
      "FILED",
      "CLOSED",
      "FILED",
    ]);
    expect(await db.auditLog.count({ where: { entityId: e.id, action: { startsWith: "engagement.signoff." } } })).toBe(
      2,
    );
  });

  it("clears sign-offs when work is sent back", async () => {
    const a = await makeStaff();
    const b = await makeStaff();
    const e = await newJob(a);
    for (const s of ["IN_PREPARATION", "IN_REVIEW"] as const) await move(a, e.id, s);
    await move(b, e.id, "READY_TO_SIGN");
    await move(b, e.id, "IN_REVIEW", { comment: "Query on dividends" });
    let now = await getEngagement(a, e.id);
    expect([now.preparedById, now.reviewedById]).toEqual([a.userId, null]);
    await move(b, e.id, "IN_PREPARATION");
    now = await getEngagement(a, e.id);
    expect([now.preparedById, now.preparedAt, now.reviewedById]).toEqual([null, null, null]);
    expect(now.statusChanges.find((c) => c.toStatus === "IN_REVIEW" && c.comment)?.comment).toBe("Query on dividends");
  });

  it("rejects stale and concurrent moves", async () => {
    const ctx = await makeStaff();
    const e = await newJob(ctx);
    await expect(move(ctx, e.id, "IN_PREPARATION", { from: "IN_REVIEW" })).rejects.toThrow(ConflictError);

    const results = await Promise.allSettled([move(ctx, e.id, "IN_PREPARATION"), move(ctx, e.id, "IN_PREPARATION")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = (results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason;
    expect(rejected instanceof ConflictError || rejected instanceof ValidationError).toBe(true);
    expect((await getEngagement(ctx, e.id)).statusChanges).toHaveLength(2);
  });

  it("lets admins read jobs but not change them", async () => {
    const prep = await makeStaff();
    const admin = await makeStaff("ADMIN");
    const e = await newJob(prep);
    expect((await getEngagement(admin, e.id)).id).toBe(e.id);
    await expect(move(admin, e.id, "IN_PREPARATION")).rejects.toThrow(ForbiddenError);
    await expect(newJob(admin)).rejects.toThrow(ForbiddenError);
  });
});

describe("updateEngagement", () => {
  it("recalculates open rule-based deadlines when the period changes, leaving handled ones alone", async () => {
    const ctx = await makeStaff();
    const company = await makeClient({ type: "COMPANY", fiscalYearEnd: { month: 3, day: 31 } });
    const e = await newJob(ctx, { clientId: company.id, formTypeId: await gbFormTypeId("CT600") });
    const payment = e.deadlines.find((d) => d.kind === "PAYMENT")!;
    await db.deadline.update({ where: { id: payment.id }, data: { status: "COMPLETED", completedAt: new Date() } });

    const r = await updateEngagement(ctx, e.id, {
      name: e.name,
      periodStart: new Date("2025-07-01T00:00:00Z"),
      periodEnd: new Date("2026-06-30T00:00:00Z"),
    });
    expect(r.changed).toEqual(["period"]);
    const now = await getEngagement(ctx, e.id);
    expect(toIsoDate(now.deadlines.find((d) => d.kind === "FILING")!.dueDate)).toBe("2027-06-30");
    expect(toIsoDate(now.deadlines.find((d) => d.kind === "PAYMENT")!.dueDate)).toBe("2027-01-01"); // completed: unchanged
    expect((await listClientActivity(ctx, company.id))[0]!.summary).toContain("1 deadline recalculated");
  });

  it("validates assignees and refuses to change a filed return's period", async () => {
    const a = await makeStaff();
    const b = await makeStaff();
    const e = await newJob(a);
    await expect(
      updateEngagement(a, e.id, {
        name: e.name,
        periodStart: e.periodStart,
        periodEnd: e.periodEnd,
        preparerId: a.userId,
        reviewerId: a.userId,
      }),
    ).rejects.toThrow(ValidationError);
    await updateEngagement(a, e.id, {
      name: "Renamed",
      periodStart: e.periodStart,
      periodEnd: e.periodEnd,
      preparerId: a.userId,
      reviewerId: b.userId,
    });
    expect((await getEngagement(a, e.id)).reviewerId).toBe(b.userId);

    for (const s of ["IN_PREPARATION", "IN_REVIEW"] as const) await move(a, e.id, s);
    await move(b, e.id, "READY_TO_SIGN");
    await move(b, e.id, "FILED");
    await expect(
      updateEngagement(a, e.id, {
        name: "Renamed",
        periodStart: e.periodStart,
        periodEnd: new Date("2026-03-31T00:00:00Z"),
      }),
    ).rejects.toThrow(/filed/);
  });
});

describe("lists", () => {
  it("filters the table by assignee and search, and shows the next open deadline", async () => {
    const ctx = await makeStaff();
    const me = await makeStaff("PREPARER");
    const marker = uniq("Board");
    const client = await makeClient({ name: marker });
    const e = await newJob(ctx, { clientId: client.id, preparerId: me.userId });

    const mine = await listEngagements(ctx, { q: marker, assigneeId: me.userId, includeClosed: false, page: 1 });
    expect(mine.items.map((x) => x.id)).toEqual([e.id]);
    expect(mine.items[0]!.nextDeadline).toMatchObject({ name: "First payment on account", overdue: true });

    const board = await getBoard(ctx, { q: marker });
    expect(board.cards.map((c) => c.id)).toEqual([e.id]);
    expect(
      (await listEngagements(ctx, { q: marker, assigneeId: ctx.userId, includeClosed: false, page: 1 })).total,
    ).toBe(0);
  });
});
