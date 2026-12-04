import { describe, expect, it } from "vitest";
import { ExtensionSchema } from "@/features/deadlines/schemas";
import {
  addManualDeadline,
  getDashboard,
  listDeadlines,
  saveExtension,
  setDeadlineStatus,
} from "@/features/deadlines/server/service";
import { CreateEngagementSchema } from "@/features/engagements/schemas";
import { createEngagement, getEngagement } from "@/features/engagements/server/service";
import { parseIsoDate, toIsoDate } from "@/lib/dates";
import type { StaffContext } from "@/server/authz/guards";
import { db } from "@/server/db";
import { ForbiddenError, ValidationError } from "@/server/errors";
import { firmToday } from "@/server/today";
import { gbFormTypeId, makeClient, makeStaff } from "./helpers";

const d = (s: string) => parseIsoDate(s)!;

async function job(ctx: StaffContext, taxYear: number, extra: Record<string, unknown> = {}) {
  const client = await makeClient();
  const { id } = await createEngagement(
    ctx,
    CreateEngagementSchema.parse({
      clientId: client.id,
      formTypeId: await gbFormTypeId("SA100"),
      taxYear: String(taxYear),
      ...extra,
    }),
  );
  return getEngagement(ctx, id);
}

const ext = (input: Record<string, string>) => ExtensionSchema.parse(input);

describe("deadline status", () => {
  it("completes, waives and reopens, with activity and audit", async () => {
    const ctx = await makeStaff();
    const e = await job(ctx, 2030);
    const [first] = e.deadlines;
    await setDeadlineStatus(ctx, first!.id, "COMPLETED");
    expect((await db.deadline.findUniqueOrThrow({ where: { id: first!.id } })).completedAt).not.toBeNull();
    await setDeadlineStatus(ctx, first!.id, "OPEN");
    expect((await db.deadline.findUniqueOrThrow({ where: { id: first!.id } })).completedAt).toBeNull();
    await setDeadlineStatus(ctx, first!.id, "WAIVED");
    expect(await db.auditLog.count({ where: { entityId: first!.id, action: "deadline.status.change" } })).toBe(3);
  });

  it("adds manual deadlines, but not to closed jobs", async () => {
    const ctx = await makeStaff();
    const e = await job(ctx, 2030);
    await addManualDeadline(ctx, { engagementId: e.id, name: "Chase P11D", kind: "OTHER", dueDate: d("2030-05-01") });
    const now = await getEngagement(ctx, e.id);
    expect(now.deadlines.find((x) => x.name === "Chase P11D")).toMatchObject({
      name: "Chase P11D",
      isManual: true,
      ruleId: null,
    });
    await db.engagement.update({ where: { id: e.id }, data: { status: "CLOSED" } });
    await expect(
      addManualDeadline(ctx, { engagementId: e.id, name: "X", kind: "OTHER", dueDate: d("2030-05-01") }),
    ).rejects.toThrow(/Reopen/);
  });

  it("is read-only for admins", async () => {
    const prep = await makeStaff();
    const admin = await makeStaff("ADMIN");
    const e = await job(prep, 2030);
    await expect(setDeadlineStatus(admin, e.deadlines[0]!.id, "COMPLETED")).rejects.toThrow(ForbiddenError);
    await expect(saveExtension(admin, { deadlineId: e.deadlines[0]!.id }, ext({ status: "PLANNED" }))).rejects.toThrow(
      ForbiddenError,
    );
  });
});

describe("extensions", () => {
  it("tracks planned → requested → granted (moving the due date) → rejected (restoring it)", async () => {
    const ctx = await makeStaff();
    const e = await job(ctx, 2030);
    const filing = e.deadlines.find((x) => x.kind === "FILING")!;
    expect(toIsoDate(filing.dueDate)).toBe("2031-01-31");

    const { id } = await saveExtension(ctx, { deadlineId: filing.id }, ext({ status: "PLANNED" }));
    await expect(saveExtension(ctx, { deadlineId: filing.id }, ext({ status: "PLANNED" }))).rejects.toThrow(
      /already has an extension/,
    );

    await saveExtension(
      ctx,
      { deadlineId: filing.id, extensionId: id },
      ext({ status: "REQUESTED", reference: "HMRC-1" }),
    );
    let row = await db.extension.findUniqueOrThrow({ where: { id } });
    expect(row.requestedAt).not.toBeNull();

    await expect(
      saveExtension(
        ctx,
        { deadlineId: filing.id, extensionId: id },
        ext({ status: "GRANTED", newDueDate: "2031-01-15" }),
      ),
    ).rejects.toMatchObject({ fieldErrors: { newDueDate: [expect.stringContaining("after the original")] } });

    await saveExtension(
      ctx,
      { deadlineId: filing.id, extensionId: id },
      ext({ status: "GRANTED", newDueDate: "2031-03-31" }),
    );
    let deadline = await db.deadline.findUniqueOrThrow({ where: { id: filing.id } });
    expect([toIsoDate(deadline.originalDueDate), toIsoDate(deadline.dueDate)]).toEqual(["2031-01-31", "2031-03-31"]);
    row = await db.extension.findUniqueOrThrow({ where: { id } });
    expect(row.decidedAt).not.toBeNull();
    expect(row.reference).toBeNull(); // not re-sent → cleared (form always sends the current value)

    await saveExtension(ctx, { deadlineId: filing.id, extensionId: id }, ext({ status: "REJECTED" }));
    deadline = await db.deadline.findUniqueOrThrow({ where: { id: filing.id } });
    expect(toIsoDate(deadline.dueDate)).toBe("2031-01-31");

    // After a rejection, a fresh extension can be started
    await saveExtension(ctx, { deadlineId: filing.id }, ext({ status: "REQUESTED" }));
    expect(await db.extension.count({ where: { deadlineId: filing.id } })).toBe(2);
  });

  it("requires a date to grant, and an open deadline", async () => {
    expect(ExtensionSchema.safeParse({ status: "GRANTED" }).success).toBe(false);
    const ctx = await makeStaff();
    const e = await job(ctx, 2030);
    await setDeadlineStatus(ctx, e.deadlines[0]!.id, "COMPLETED");
    await expect(saveExtension(ctx, { deadlineId: e.deadlines[0]!.id }, ext({ status: "PLANNED" }))).rejects.toThrow(
      ValidationError,
    );
  });

  it("keeps a granted extension when the period changes (no recalculation)", async () => {
    const ctx = await makeStaff();
    const e = await job(ctx, 2030);
    const filing = e.deadlines.find((x) => x.kind === "FILING")!;
    await saveExtension(ctx, { deadlineId: filing.id }, ext({ status: "GRANTED", newDueDate: "2031-04-30" }));
    const { updateEngagement } = await import("@/features/engagements/server/service");
    await updateEngagement(ctx, e.id, { name: e.name, periodStart: d("2029-04-06"), periodEnd: d("2030-03-31") });
    expect(toIsoDate((await db.deadline.findUniqueOrThrow({ where: { id: filing.id } })).dueDate)).toBe("2031-04-30");
  });
});

describe("calendar and dashboard", () => {
  it("computes overdue from the firm's today and lists overdue first", async () => {
    const ctx = await makeStaff();
    const past = await job(ctx, 2020); // all deadlines long gone
    const future = await job(ctx, 2030);

    const overdue = await listDeadlines(ctx, { view: "list", range: "overdue" });
    const ids = new Set(overdue.items.map((i) => i.id));
    expect(past.deadlines.every((x) => ids.has(x.id))).toBe(true);
    expect(future.deadlines.some((x) => ids.has(x.id))).toBe(false);
    expect(overdue.items.every((i) => i.overdue && i.daysUntil < 0)).toBe(true);
    expect(overdue.items.every((i) => i.dueDate < firmToday())).toBe(true);

    // Completing removes it from overdue
    await setDeadlineStatus(ctx, past.deadlines[0]!.id, "COMPLETED");
    const after = await listDeadlines(ctx, { view: "list", range: "overdue" });
    expect(after.items.some((i) => i.id === past.deadlines[0]!.id)).toBe(false);
  });

  it("shows a whole month including completed items", async () => {
    const ctx = await makeStaff();
    const e = await job(ctx, 2030);
    await setDeadlineStatus(ctx, e.deadlines[0]!.id, "COMPLETED"); // 31 Jan 2030
    const month = await listDeadlines(ctx, { view: "month", range: "90", month: "2030-01" });
    expect(month.items.find((i) => i.id === e.deadlines[0]!.id)).toMatchObject({ status: "COMPLETED", overdue: false });
    expect(month.items.every((i) => toIsoDate(i.dueDate).startsWith("2030-01"))).toBe(true);
  });

  it("counts workload and overdue per person", async () => {
    const ctx = await makeStaff();
    const prep = await makeStaff("PREPARER", "Workload Person");
    await job(ctx, 2020, { preparerId: prep.userId });
    await job(ctx, 2030, { preparerId: prep.userId });
    const dash = await getDashboard(ctx);
    const row = dash.workload.find((w) => w.id === prep.userId)!;
    expect(row).toMatchObject({ preparing: 2, toReview: 0, overdue: 4 });
    expect(dash.overdueCount).toBeGreaterThanOrEqual(4);
    expect(dash.statusCounts.AWAITING_DOCUMENTS).toBeGreaterThanOrEqual(2);
  });
});
