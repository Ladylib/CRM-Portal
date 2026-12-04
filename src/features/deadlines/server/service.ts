import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { DeadlineStatus } from "@/generated/prisma/enums";
import { recordActivity } from "@/features/activity/server/service";
import { recordAudit } from "@/features/audit/server/audit";
import { OPEN_STATUSES, type STATUS_LABEL } from "@/features/engagements/workflow";
import { addDays, daysBetween, formatDate, utcDate } from "@/lib/dates";
import { assertCan, assertStaff, type AuthContext, type StaffContext } from "@/server/authz/guards";
import { db } from "@/server/db";
import { NotFoundError, ValidationError } from "@/server/errors";
import { firmToday } from "@/server/today";
import { EXTENSION_STATUS_LABEL, type AddDeadlineInput, type DeadlineQuery, type ExtensionInput } from "../schemas";

const LIST_LIMIT = 500;

function staff(ctx: AuthContext): StaffContext {
  assertStaff(ctx);
  return ctx;
}

async function requireDeadline(id: string) {
  const d = await db.deadline.findUnique({
    where: { id },
    include: { engagement: { select: { id: true, name: true, clientId: true, status: true } } },
  });
  if (!d) throw new NotFoundError("Deadline");
  return d;
}

function assigneeWhere(assigneeId?: string): Prisma.DeadlineWhereInput {
  return assigneeId
    ? { engagement: { OR: [{ preparerId: assigneeId }, { reviewerId: assigneeId }, { partnerId: assigneeId }] } }
    : {};
}

const listSelect = {
  id: true,
  name: true,
  kind: true,
  status: true,
  dueDate: true,
  originalDueDate: true,
  engagement: {
    select: {
      id: true,
      name: true,
      status: true,
      client: { select: { id: true, displayName: true } },
      preparer: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.DeadlineSelect;

// ───────────────────────── Reads ─────────────────────────

/**
 * Compliance calendar. "Overdue" is computed against the firm's today, never stored.
 * List ranges always include overdue items first, so nothing slips off the bottom.
 */
export async function listDeadlines(ctx: AuthContext, query: DeadlineQuery) {
  const s = staff(ctx);
  assertCan(s, "engagement:read");
  const today = firmToday();

  let where: Prisma.DeadlineWhereInput;
  let monthStart: Date | null = null;
  if (query.view === "month") {
    const [y, m] = (query.month ?? `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, "0")}`)
      .split("-")
      .map(Number) as [number, number];
    monthStart = utcDate(y, m, 1);
    where = { dueDate: { gte: monthStart, lt: utcDate(y, m + 1, 1) } };
  } else if (query.range === "overdue") {
    where = { status: "OPEN", dueDate: { lt: today } };
  } else if (query.range === "open") {
    where = { status: "OPEN" };
  } else {
    where = { status: "OPEN", dueDate: { lte: addDays(today, Number(query.range)) } };
  }

  const rows = await db.deadline.findMany({
    where: { ...where, kind: query.kind, ...assigneeWhere(query.assigneeId) },
    orderBy: [{ dueDate: "asc" }, { name: "asc" }],
    take: LIST_LIMIT,
    select: listSelect,
  });
  return {
    today,
    monthStart,
    truncated: rows.length === LIST_LIMIT,
    items: rows.map((d) => ({
      ...d,
      overdue: d.status === "OPEN" && d.dueDate < today,
      daysUntil: daysBetween(today, d.dueDate),
    })),
  };
}

/** Dashboard figures: overdue and upcoming deadlines, jobs by status, workload per person. */
export async function getDashboard(ctx: AuthContext) {
  const s = staff(ctx);
  assertCan(s, "engagement:read");
  const today = firmToday();

  const [overdue, dueSoon, byStatus, staffUsers, openJobs] = await Promise.all([
    db.deadline.findMany({
      where: { status: "OPEN", dueDate: { lt: today } },
      orderBy: { dueDate: "asc" },
      select: {
        ...listSelect,
        engagement: { select: { ...listSelect.engagement.select, preparerId: true, reviewerId: true } },
      },
    }),
    db.deadline.findMany({
      where: { status: "OPEN", dueDate: { gte: today, lte: addDays(today, 14) } },
      orderBy: [{ dueDate: "asc" }, { name: "asc" }],
      take: 10,
      select: listSelect,
    }),
    db.engagement.groupBy({ by: ["status"], _count: { _all: true } }),
    db.user.findMany({
      where: { isActive: true, role: { in: ["PARTNER", "PREPARER"] } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, role: true },
    }),
    db.engagement.findMany({
      where: { status: { in: [...OPEN_STATUSES] } },
      select: { status: true, preparerId: true, reviewerId: true },
    }),
  ]);

  const statusCounts = Object.fromEntries(byStatus.map((r) => [r.status, r._count._all])) as Partial<
    Record<keyof typeof STATUS_LABEL, number>
  >;

  // Workload: open jobs each person prepares / reviews (review counts only once it's in review),
  // and overdue deadlines on jobs they're assigned to.
  const workload = staffUsers.map((u) => ({
    ...u,
    preparing: openJobs.filter((j) => j.preparerId === u.id).length,
    toReview: openJobs.filter((j) => j.reviewerId === u.id && j.status === "IN_REVIEW").length,
    reviewing: openJobs.filter((j) => j.reviewerId === u.id).length,
    overdue: overdue.filter((d) => d.engagement.preparerId === u.id || d.engagement.reviewerId === u.id).length,
  }));
  const unassigned = openJobs.filter((j) => !j.preparerId).length;

  const withFlags = <T extends { dueDate: Date }>(d: T) => ({ ...d, daysUntil: daysBetween(today, d.dueDate) });
  return {
    today,
    overdueCount: overdue.length,
    overdue: overdue.slice(0, 10).map(withFlags),
    dueSoon: dueSoon.map(withFlags),
    statusCounts,
    openJobCount: openJobs.length,
    workload,
    unassigned,
  };
}

// ───────────────────────── Writes ─────────────────────────

export async function addManualDeadline(ctx: AuthContext, input: AddDeadlineInput) {
  const s = staff(ctx);
  assertCan(s, "engagement:write");
  const e = await db.engagement.findUnique({
    where: { id: input.engagementId },
    select: { id: true, name: true, clientId: true, status: true },
  });
  if (!e) throw new NotFoundError("Job");
  if (e.status === "CLOSED") throw new ValidationError("Reopen the job before adding deadlines.");

  return db.$transaction(async (tx) => {
    const d = await tx.deadline.create({
      data: {
        engagementId: e.id,
        name: input.name,
        kind: input.kind,
        originalDueDate: input.dueDate,
        dueDate: input.dueDate,
        isManual: true,
      },
    });
    await recordActivity(
      {
        clientId: e.clientId,
        engagementId: e.id,
        actorId: s.userId,
        type: "deadline.added",
        summary: `${s.name} added the deadline "${input.name}" (${formatDate(input.dueDate)}) to ${e.name}`,
      },
      tx,
    );
    await recordAudit(
      {
        action: "deadline.create",
        actorId: s.userId,
        actorRole: s.role,
        entityType: "Deadline",
        entityId: d.id,
        clientId: e.clientId,
      },
      { tx },
    );
    return { id: d.id };
  });
}

const STATUS_VERB: Record<DeadlineStatus, string> = { OPEN: "reopened", COMPLETED: "completed", WAIVED: "waived" };

export async function setDeadlineStatus(ctx: AuthContext, deadlineId: string, status: DeadlineStatus) {
  const s = staff(ctx);
  assertCan(s, "engagement:write");
  const d = await requireDeadline(deadlineId);
  if (d.status === status) return;

  await db.$transaction(async (tx) => {
    await tx.deadline.update({
      where: { id: d.id },
      data: { status, completedAt: status === "OPEN" ? null : new Date() },
    });
    await recordActivity(
      {
        clientId: d.engagement.clientId,
        engagementId: d.engagement.id,
        actorId: s.userId,
        type: `deadline.${STATUS_VERB[status]}`,
        summary: `${s.name} ${STATUS_VERB[status]} "${d.name}" on ${d.engagement.name}`,
      },
      tx,
    );
    await recordAudit(
      {
        action: "deadline.status.change",
        actorId: s.userId,
        actorRole: s.role,
        entityType: "Deadline",
        entityId: d.id,
        clientId: d.engagement.clientId,
        metadata: { from: d.status, to: status },
      },
      { tx },
    );
  });
}

/**
 * Creates or updates the extension on a deadline. A deadline has at most one active
 * (planned/requested/granted) extension; a granted one moves the deadline's due date, and
 * anything else puts it back to the original date.
 */
export async function saveExtension(
  ctx: AuthContext,
  target: { deadlineId: string; extensionId?: string },
  input: ExtensionInput,
) {
  const s = staff(ctx);
  assertCan(s, "engagement:write");
  const d = await requireDeadline(target.deadlineId);
  if (d.status !== "OPEN") throw new ValidationError("Reopen the deadline before changing its extension.");
  if (input.status === "GRANTED" && input.newDueDate && input.newDueDate <= d.originalDueDate) {
    throw new ValidationError("Please fix the highlighted fields.", {
      newDueDate: [`The extended date must be after the original due date (${formatDate(d.originalDueDate)}).`],
    });
  }

  const existing = target.extensionId
    ? await db.extension.findFirst({ where: { id: target.extensionId, deadlineId: d.id } })
    : null;
  if (target.extensionId && !existing) throw new NotFoundError("Extension");
  if (!existing) {
    const active = await db.extension.count({ where: { deadlineId: d.id, status: { not: "REJECTED" } } });
    if (active > 0)
      throw new ValidationError("This deadline already has an extension in progress. Update that one instead.");
  }

  const now = new Date();
  const data = {
    status: input.status,
    reference: input.reference ?? null,
    notes: input.notes ?? null,
    newDueDate: input.status === "GRANTED" ? input.newDueDate! : (input.newDueDate ?? null),
    requestedAt: input.status === "PLANNED" ? null : (existing?.requestedAt ?? now),
    decidedAt: input.status === "GRANTED" || input.status === "REJECTED" ? (existing?.decidedAt ?? now) : null,
  };
  const dueDate = input.status === "GRANTED" ? input.newDueDate! : d.originalDueDate;

  return db.$transaction(async (tx) => {
    const ext = existing
      ? await tx.extension.update({ where: { id: existing.id }, data })
      : await tx.extension.create({ data: { ...data, deadlineId: d.id, createdById: s.userId } });
    if (dueDate.getTime() !== d.dueDate.getTime()) {
      await tx.deadline.update({ where: { id: d.id }, data: { dueDate } });
    }
    await recordActivity(
      {
        clientId: d.engagement.clientId,
        engagementId: d.engagement.id,
        actorId: s.userId,
        type: "extension.saved",
        summary:
          `${s.name} marked the extension for "${d.name}" as ${EXTENSION_STATUS_LABEL[input.status].toLowerCase()}` +
          (input.status === "GRANTED" ? ` (now due ${formatDate(dueDate)})` : ""),
      },
      tx,
    );
    await recordAudit(
      {
        action: existing ? "extension.update" : "extension.create",
        actorId: s.userId,
        actorRole: s.role,
        entityType: "Extension",
        entityId: ext.id,
        clientId: d.engagement.clientId,
        metadata: { status: input.status, from: existing?.status ?? null },
      },
      { tx },
    );
    return { id: ext.id, dueDate };
  });
}
