import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { EngagementStatus } from "@/generated/prisma/enums";
import { recordActivity } from "@/features/activity/server/service";
import { recordAudit } from "@/features/audit/server/audit";
import {
  computeDueDate,
  defaultEngagementName,
  defaultPeriod,
  extendedDueDate,
  generateDeadlines,
  validatePeriod,
  type HolidaySet,
} from "@/features/deadlines/engine";
import { addDays, toIsoDate } from "@/lib/dates";
import { assertCan, assertStaff, can, type AuthContext, type StaffContext } from "@/server/authz/guards";
import { db, type DbTx } from "@/server/db";
import { ConflictError, NotFoundError, ValidationError } from "@/server/errors";
import { firmToday } from "@/server/today";
import type { ChangeStatusInput, CreateEngagementInput, EngagementListQuery, UpdateEngagementInput } from "../schemas";
import { checkTransition, STATUS_LABEL, type TransitionEffect } from "../workflow";

export const PAGE_SIZE = 50;
const BOARD_LIMIT = 500;
/** Closed jobs stay on the board this long. */
const BOARD_CLOSED_DAYS = 30;

function staff(ctx: AuthContext): StaffContext {
  assertStaff(ctx);
  return ctx;
}

const personSelect = { select: { id: true, name: true } } as const;

/** Only open deadlines feed "next due" and overdue flags. */
const nextDeadlineInclude = {
  where: { status: "OPEN" },
  orderBy: { dueDate: "asc" },
  take: 1,
  select: { id: true, name: true, dueDate: true },
} satisfies Prisma.Engagement$deadlinesArgs;

function withNextDue<T extends { deadlines: Array<{ dueDate: Date; name: string }> }>(e: T, today: Date) {
  const { deadlines, ...rest } = e;
  const next = deadlines[0] ?? null;
  return { ...rest, nextDeadline: next ? { ...next, overdue: next.dueDate < today } : null };
}

async function holidaysFor(jurisdictionId: string, tx: DbTx = db): Promise<HolidaySet> {
  const rows = await tx.jurisdictionHoliday.findMany({ where: { jurisdictionId }, select: { date: true } });
  return new Set(rows.map((r) => toIsoDate(r.date)));
}

/** Validates that assignees are active staff who can sign off, and that preparer ≠ reviewer. */
async function validateAssignees(
  input: { preparerId?: string; reviewerId?: string; partnerId?: string },
  tx: DbTx = db,
) {
  const ids = [input.preparerId, input.reviewerId, input.partnerId].filter((x): x is string => Boolean(x));
  const valid = new Set(
    (
      await tx.user.findMany({
        where: { id: { in: ids }, isActive: true, role: { in: ["PARTNER", "PREPARER"] } },
        select: { id: true },
      })
    ).map((u) => u.id),
  );
  const errors: Record<string, string[]> = {};
  for (const field of ["preparerId", "reviewerId", "partnerId"] as const) {
    const id = input[field];
    if (id && !valid.has(id)) errors[field] = ["Choose an active partner or preparer."];
  }
  if (input.preparerId && input.preparerId === input.reviewerId) {
    errors.reviewerId = ["The reviewer must be someone other than the preparer."];
  }
  if (Object.keys(errors).length) throw new ValidationError("Please fix the highlighted fields.", errors);
}

// ───────────────────────── Reads ─────────────────────────

export async function listEngagements(ctx: AuthContext, query: EngagementListQuery) {
  const s = staff(ctx);
  assertCan(s, "engagement:read");
  const where: Prisma.EngagementWhereInput = {
    status: query.status ?? (query.includeClosed ? undefined : { not: "CLOSED" }),
    formTypeId: query.formTypeId,
    taxYear: query.taxYear,
    ...(query.assigneeId
      ? { OR: [{ preparerId: query.assigneeId }, { reviewerId: query.assigneeId }, { partnerId: query.assigneeId }] }
      : {}),
    ...(query.q
      ? {
          AND: [
            {
              OR: [
                { name: { contains: query.q, mode: "insensitive" } },
                { client: { displayName: { contains: query.q, mode: "insensitive" } } },
              ],
            },
          ],
        }
      : {}),
  };
  const today = firmToday();
  const [total, rows] = await Promise.all([
    db.engagement.count({ where }),
    db.engagement.findMany({
      where,
      orderBy: [{ taxYear: "desc" }, { client: { displayName: "asc" } }, { id: "asc" }],
      skip: (query.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        name: true,
        status: true,
        taxYear: true,
        client: { select: { id: true, displayName: true } },
        formType: { select: { code: true } },
        preparer: personSelect,
        reviewer: personSelect,
        deadlines: nextDeadlineInclude,
      },
    }),
  ]);
  return {
    items: rows.map((r) => withNextDue(r, today)),
    total,
    page: query.page,
    pageSize: PAGE_SIZE,
    pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
  };
}

export type BoardCard = Awaited<ReturnType<typeof getBoard>>["cards"][number];

/** Jobs for the kanban board: all open/filed jobs plus recently closed ones. */
export async function getBoard(ctx: AuthContext, filter: { assigneeId?: string; q?: string } = {}) {
  const s = staff(ctx);
  assertCan(s, "engagement:read");
  const today = firmToday();
  const rows = await db.engagement.findMany({
    where: {
      OR: [{ status: { not: "CLOSED" } }, { closedAt: { gte: addDays(today, -BOARD_CLOSED_DAYS) } }],
      ...(filter.assigneeId
        ? {
            AND: [
              {
                OR: [
                  { preparerId: filter.assigneeId },
                  { reviewerId: filter.assigneeId },
                  { partnerId: filter.assigneeId },
                ],
              },
            ],
          }
        : {}),
      ...(filter.q ? { client: { displayName: { contains: filter.q, mode: "insensitive" } } } : {}),
    },
    take: BOARD_LIMIT,
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      name: true,
      status: true,
      preparedById: true,
      reviewedById: true,
      client: { select: { id: true, displayName: true } },
      preparer: personSelect,
      reviewer: personSelect,
      deadlines: nextDeadlineInclude,
    },
  });
  // Most urgent first within each column; jobs without open deadlines last.
  const cards = rows
    .map((r) => withNextDue(r, today))
    .sort((a, b) => (a.nextDeadline?.dueDate.getTime() ?? Infinity) - (b.nextDeadline?.dueDate.getTime() ?? Infinity));
  return { cards, truncated: rows.length === BOARD_LIMIT };
}

export async function getEngagement(ctx: AuthContext, id: string) {
  const s = staff(ctx);
  assertCan(s, "engagement:read");
  const e = await db.engagement.findUnique({
    where: { id },
    include: {
      client: { select: { id: true, displayName: true, type: true, jurisdictionId: true } },
      formType: { select: { id: true, code: true, name: true } },
      preparer: personSelect,
      reviewer: personSelect,
      partner: personSelect,
      preparedBy: personSelect,
      reviewedBy: personSelect,
      deadlines: {
        orderBy: [{ dueDate: "asc" }, { name: "asc" }],
        include: {
          rule: true,
          extensions: { orderBy: { createdAt: "asc" }, include: { createdBy: { select: { name: true } } } },
        },
      },
      statusChanges: { orderBy: { changedAt: "desc" }, take: 50, include: { changedBy: { select: { name: true } } } },
    },
  });
  if (!e) throw new NotFoundError("Job");
  const today = firmToday();
  const holidays = await holidaysFor(e.client.jurisdictionId);
  return {
    ...e,
    deadlines: e.deadlines.map(({ rule, ...d }) => ({
      ...d,
      overdue: d.status === "OPEN" && d.dueDate < today,
      /** Pre-fill for a granted extension, from the rule's data (null when the rule has none). */
      suggestedExtensionDate: rule ? extendedDueDate(rule, d.originalDueDate, holidays) : null,
    })),
  };
}

/** Engagements for one client (client profile page). */
export async function listClientEngagements(ctx: AuthContext, clientId: string) {
  const s = staff(ctx);
  assertCan(s, "engagement:read");
  const today = firmToday();
  const rows = await db.engagement.findMany({
    where: { clientId },
    orderBy: [{ taxYear: "desc" }, { name: "asc" }],
    select: { id: true, name: true, status: true, taxYear: true, deadlines: nextDeadlineInclude },
  });
  return rows.map((r) => withNextDue(r, today));
}

/** Active staff who can be assigned (and sign off). */
export async function listAssignableStaff(ctx: AuthContext) {
  const s = staff(ctx);
  assertCan(s, "engagement:read");
  return db.user.findMany({
    where: { isActive: true, role: { in: ["PARTNER", "PREPARER"] } },
    orderBy: { name: "asc" },
    select: { id: true, name: true, role: true },
  });
}

/** Everything the "new job" form needs for one client: eligible forms + period defaults. */
export async function getNewEngagementOptions(ctx: AuthContext, clientId: string) {
  const s = staff(ctx);
  assertCan(s, "engagement:write");
  const client = await db.client.findUnique({
    where: { id: clientId },
    include: { jurisdiction: { select: { personalTaxYearEndMonth: true, personalTaxYearEndDay: true } } },
  });
  if (!client) throw new NotFoundError("Client");
  const [formTypes, assignees, existing] = await Promise.all([
    db.taxFormType.findMany({
      where: { jurisdictionId: client.jurisdictionId, isActive: true, entityTypes: { has: client.type } },
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true, periodBasis: true },
    }),
    listAssignableStaff(s),
    db.engagement.findMany({ where: { clientId }, select: { formTypeId: true, taxYear: true } }),
  ]);
  return {
    client: {
      id: client.id,
      displayName: client.displayName,
      archived: client.status === "ARCHIVED",
      managerId: client.managerId,
      fiscalYearEnd:
        client.fiscalYearEndMonth && client.fiscalYearEndDay
          ? { month: client.fiscalYearEndMonth, day: client.fiscalYearEndDay }
          : null,
    },
    taxYearEnd: { month: client.jurisdiction.personalTaxYearEndMonth, day: client.jurisdiction.personalTaxYearEndDay },
    formTypes,
    assignees,
    existing: existing.map((x) => `${x.formTypeId}:${x.taxYear}`),
    defaultTaxYear: firmToday().getUTCFullYear(),
  };
}

// ───────────────────────── Writes ─────────────────────────

export async function createEngagement(ctx: AuthContext, input: CreateEngagementInput) {
  const s = staff(ctx);
  assertCan(s, "engagement:write");

  const client = await db.client.findUnique({ where: { id: input.clientId }, include: { jurisdiction: true } });
  if (!client) throw new NotFoundError("Client");
  if (client.status === "ARCHIVED") throw new ValidationError("Restore this client before adding a job.");

  const formType = await db.taxFormType.findFirst({
    where: { id: input.formTypeId, jurisdictionId: client.jurisdictionId, isActive: true },
    include: { deadlineRules: true },
  });
  if (!formType || !formType.entityTypes.includes(client.type)) {
    throw new ValidationError("Please fix the highlighted fields.", {
      formTypeId: ["Choose a form for this type of client."],
    });
  }

  // Period: explicit (both dates) or derived from the form's basis.
  let period: { periodStart: Date; periodEnd: Date } | null;
  if (input.periodStart || input.periodEnd) {
    if (!input.periodStart || !input.periodEnd) {
      throw new ValidationError("Please fix the highlighted fields.", {
        periodStart: ["Enter both the start and end dates, or neither."],
      });
    }
    period = { periodStart: input.periodStart, periodEnd: input.periodEnd };
    if (period.periodEnd.getUTCFullYear() !== input.taxYear) {
      throw new ValidationError("Please fix the highlighted fields.", {
        periodEnd: [`The period must end in ${input.taxYear} (the job's year is the year its period ends).`],
      });
    }
  } else {
    period = defaultPeriod({
      basis: formType.periodBasis,
      taxYear: input.taxYear,
      taxYearEnd: {
        month: client.jurisdiction.personalTaxYearEndMonth,
        day: client.jurisdiction.personalTaxYearEndDay,
      },
      fiscalYearEnd:
        client.fiscalYearEndMonth && client.fiscalYearEndDay
          ? { month: client.fiscalYearEndMonth, day: client.fiscalYearEndDay }
          : null,
    });
    if (!period) {
      throw new ValidationError("Please fix the highlighted fields.", {
        periodEnd: ["This client has no year end recorded. Enter the accounting period."],
      });
    }
  }
  const periodError = validatePeriod(period.periodStart, period.periodEnd);
  if (periodError) throw new ValidationError("Please fix the highlighted fields.", { periodEnd: [periodError] });

  await validateAssignees(input);

  const duplicate = await db.engagement.findUnique({
    where: { clientId_formTypeId_taxYear: { clientId: client.id, formTypeId: formType.id, taxYear: input.taxYear } },
    select: { id: true },
  });
  const duplicateError = () =>
    new ValidationError("Please fix the highlighted fields.", {
      taxYear: [`${client.displayName} already has a ${formType.code} job for ${input.taxYear}.`],
    });
  if (duplicate) throw duplicateError();

  const holidays = await holidaysFor(client.jurisdictionId);
  const deadlines = generateDeadlines(
    formType.deadlineRules,
    { periodEnd: period.periodEnd, taxYear: input.taxYear },
    holidays,
  );
  const name = input.name ?? defaultEngagementName(formType.code, period.periodStart, period.periodEnd);

  try {
    return await db.$transaction(async (tx) => {
      const e = await tx.engagement.create({
        data: {
          clientId: client.id,
          formTypeId: formType.id,
          taxYear: input.taxYear,
          name,
          ...period,
          preparerId: input.preparerId,
          reviewerId: input.reviewerId,
          partnerId: input.partnerId,
          deadlines: {
            create: deadlines.map((d) => ({
              ruleId: d.ruleId,
              name: d.name,
              kind: d.kind,
              originalDueDate: d.dueDate,
              dueDate: d.dueDate,
            })),
          },
          statusChanges: { create: { toStatus: "AWAITING_DOCUMENTS", changedById: s.userId } },
        },
      });
      await recordActivity(
        {
          clientId: client.id,
          engagementId: e.id,
          actorId: s.userId,
          type: "engagement.created",
          summary: `${s.name} created the job ${name}`,
        },
        tx,
      );
      await recordAudit(
        {
          action: "engagement.create",
          actorId: s.userId,
          actorRole: s.role,
          entityType: "Engagement",
          entityId: e.id,
          clientId: client.id,
          metadata: { formType: formType.code, taxYear: input.taxYear, deadlines: deadlines.length },
        },
        { tx },
      );
      return { id: e.id };
    });
  } catch (err) {
    // Lost a race with a concurrent create of the same job.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw duplicateError();
    throw err;
  }
}

async function requireEngagement(id: string, tx: DbTx = db) {
  const e = await tx.engagement.findUnique({
    where: { id },
    include: { client: { select: { jurisdictionId: true } } },
  });
  if (!e) throw new NotFoundError("Job");
  return e;
}

export async function updateEngagement(ctx: AuthContext, id: string, input: UpdateEngagementInput) {
  const s = staff(ctx);
  assertCan(s, "engagement:write");
  const e = await requireEngagement(id);

  const periodChanged =
    e.periodStart.getTime() !== input.periodStart.getTime() || e.periodEnd.getTime() !== input.periodEnd.getTime();
  if (periodChanged) {
    if (e.status === "FILED" || e.status === "CLOSED") {
      throw new ValidationError("The period of a filed return can't be changed.", {
        periodEnd: ["Filed returns keep their period."],
      });
    }
    const err = validatePeriod(input.periodStart, input.periodEnd);
    if (err) throw new ValidationError("Please fix the highlighted fields.", { periodEnd: [err] });
    if (input.periodEnd.getUTCFullYear() !== e.taxYear) {
      throw new ValidationError("Please fix the highlighted fields.", {
        periodEnd: [`The period must end in ${e.taxYear}.`],
      });
    }
  }
  await validateAssignees(input);

  const changed = (
    [
      ["name", e.name !== input.name],
      ["period", periodChanged],
      ["preparer", e.preparerId !== (input.preparerId ?? null)],
      ["reviewer", e.reviewerId !== (input.reviewerId ?? null)],
      ["partner", e.partnerId !== (input.partnerId ?? null)],
    ] as const
  )
    .filter(([, c]) => c)
    .map(([f]) => f);
  if (changed.length === 0) return { changed };

  await db.$transaction(async (tx) => {
    await tx.engagement.update({
      where: { id },
      data: {
        name: input.name,
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
        preparerId: input.preparerId ?? null,
        reviewerId: input.reviewerId ?? null,
        partnerId: input.partnerId ?? null,
      },
    });
    let recalculated = 0;
    if (periodChanged) recalculated = await recalculateDeadlines(tx, id, input.periodEnd, e.client.jurisdictionId);
    await recordActivity(
      {
        clientId: e.clientId,
        engagementId: id,
        actorId: s.userId,
        type: "engagement.updated",
        summary: `${s.name} updated ${input.name}: ${changed.join(", ")}${recalculated ? ` (${recalculated} deadline${recalculated === 1 ? "" : "s"} recalculated)` : ""}`,
      },
      tx,
    );
    await recordAudit(
      {
        action: "engagement.update",
        actorId: s.userId,
        actorRole: s.role,
        entityType: "Engagement",
        entityId: id,
        clientId: e.clientId,
        metadata: { fields: [...changed], recalculated },
      },
      { tx },
    );
  });
  return { changed };
}

/**
 * Re-derives rule-based deadlines after a period change. Leaves alone anything a person has acted
 * on: manual deadlines, completed/waived ones, and ones with a granted extension.
 */
async function recalculateDeadlines(tx: DbTx, engagementId: string, periodEnd: Date, jurisdictionId: string) {
  const deadlines = await tx.deadline.findMany({
    where: {
      engagementId,
      isManual: false,
      status: "OPEN",
      ruleId: { not: null },
      extensions: { none: { status: "GRANTED" } },
    },
    include: { rule: true },
  });
  const holidays = await holidaysFor(jurisdictionId, tx);
  let n = 0;
  for (const d of deadlines) {
    if (!d.rule) continue;
    const due = computeDueDate(d.rule, periodEnd, holidays);
    if (due.getTime() === d.dueDate.getTime()) continue;
    await tx.deadline.update({ where: { id: d.id }, data: { originalDueDate: due, dueDate: due } });
    n++;
  }
  return n;
}

const EFFECT_TEXT: Partial<Record<TransitionEffect, string>> = {
  PREPARER_SIGNOFF: "signed off as preparer",
  REVIEWER_SIGNOFF: "signed off the review",
  CLEAR_PREPARER_SIGNOFF: "sign-offs cleared",
  CLEAR_REVIEWER_SIGNOFF: "review sign-off cleared",
  REOPEN: "reopened",
};

export async function changeEngagementStatus(ctx: AuthContext, input: ChangeStatusInput) {
  const s = staff(ctx);
  assertCan(s, "engagement:write");
  const e = await requireEngagement(input.engagementId);

  const stale = () =>
    new ConflictError(
      `Someone else has moved this job to ${STATUS_LABEL[e.status].toLowerCase()}. Refresh and try again.`,
    );
  if (input.from && input.from !== e.status) throw stale();

  const check = checkTransition(e, input.to, s.userId);
  if (!check.ok) throw new ValidationError(check.reason);
  if (check.requiresSignoffPermission) assertCan(s, "engagement:signoff");

  const now = new Date();
  const data: Prisma.EngagementUpdateManyMutationInput & {
    preparedById?: string | null;
    reviewedById?: string | null;
  } = {
    status: input.to,
  };
  for (const effect of check.effects) {
    switch (effect) {
      case "PREPARER_SIGNOFF":
        Object.assign(data, { preparedAt: now, preparedById: s.userId });
        break;
      case "REVIEWER_SIGNOFF":
        Object.assign(data, { reviewedAt: now, reviewedById: s.userId });
        break;
      case "CLEAR_PREPARER_SIGNOFF":
        Object.assign(data, { preparedAt: null, preparedById: null });
        break;
      case "CLEAR_REVIEWER_SIGNOFF":
        Object.assign(data, { reviewedAt: null, reviewedById: null });
        break;
      case "MARK_FILED":
        Object.assign(data, { filedAt: now, filingReference: input.filingReference ?? null });
        break;
      case "MARK_CLOSED":
        Object.assign(data, { closedAt: now });
        break;
      case "REOPEN":
        Object.assign(data, { closedAt: null });
        break;
    }
  }

  const effectText = check.effects.map((x) => EFFECT_TEXT[x]).filter(Boolean);
  await db.$transaction(async (tx) => {
    // Compare-and-set on the status we validated against: concurrent moves can't both apply.
    const { count } = await tx.engagement.updateMany({ where: { id: e.id, status: e.status }, data });
    if (count === 0) throw stale();
    await tx.engagementStatusChange.create({
      data: {
        engagementId: e.id,
        fromStatus: e.status,
        toStatus: input.to,
        changedById: s.userId,
        comment: input.comment,
      },
    });
    let completed = 0;
    if (check.effects.includes("MARK_FILED")) {
      ({ count: completed } = await tx.deadline.updateMany({
        where: { engagementId: e.id, kind: "FILING", status: "OPEN" },
        data: { status: "COMPLETED", completedAt: now },
      }));
    }
    await recordActivity(
      {
        clientId: e.clientId,
        engagementId: e.id,
        actorId: s.userId,
        type: "engagement.status",
        summary: `${s.name} moved ${e.name} to ${STATUS_LABEL[input.to]}${effectText.length ? ` (${effectText.join(", ")})` : ""}`,
      },
      tx,
    );
    await recordAudit(
      {
        action: "engagement.status.change",
        actorId: s.userId,
        actorRole: s.role,
        entityType: "Engagement",
        entityId: e.id,
        clientId: e.clientId,
        metadata: { from: e.status, to: input.to, effects: check.effects, filingDeadlinesCompleted: completed },
      },
      { tx },
    );
    for (const effect of check.effects) {
      if (effect === "PREPARER_SIGNOFF" || effect === "REVIEWER_SIGNOFF") {
        await recordAudit(
          {
            action: effect === "PREPARER_SIGNOFF" ? "engagement.signoff.preparer" : "engagement.signoff.reviewer",
            actorId: s.userId,
            actorRole: s.role,
            entityType: "Engagement",
            entityId: e.id,
            clientId: e.clientId,
          },
          { tx },
        );
      }
    }
  });
  return { status: input.to as EngagementStatus };
}

/** Whether the current user could perform write/sign-off actions (cosmetic: services re-check). */
export function engagementAbilities(ctx: AuthContext) {
  return { canWrite: can(ctx, "engagement:write"), canSignoff: can(ctx, "engagement:signoff") };
}

/** Active form types (for filters). */
export async function listFormTypes(ctx: AuthContext) {
  const s = staff(ctx);
  assertCan(s, "engagement:read");
  return db.taxFormType.findMany({
    where: { isActive: true },
    orderBy: { code: "asc" },
    select: { id: true, code: true, name: true },
  });
}

/** Non-archived clients for the "new job" client picker (capped; see BACKLOG: typeahead picker). */
export async function listClientChoices(ctx: AuthContext) {
  const s = staff(ctx);
  assertCan(s, "engagement:write");
  return db.client.findMany({
    where: { status: { not: "ARCHIVED" } },
    orderBy: { displayName: "asc" },
    take: 500,
    select: { id: true, displayName: true },
  });
}
