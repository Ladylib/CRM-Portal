import { randomUUID } from "node:crypto";
import type { Role } from "@/generated/prisma/enums";
import { hashPassword } from "@/features/auth/server/password";
import type { StaffContext } from "@/server/authz/guards";
import { encryptField } from "@/server/crypto";
import { db } from "@/server/db";

export const TEST_PASSWORD = "correct-horse-battery-staple";

let cachedHash: string | undefined;

/** Creates a user with a unique email. Tests never share users, so no cleanup is needed. */
export async function makeUser(opts: { role?: Role; mfaSecret?: string; active?: boolean; name?: string } = {}) {
  cachedHash ??= await hashPassword(TEST_PASSWORD);
  return db.user.create({
    data: {
      email: `user-${randomUUID()}@test.test`,
      name: opts.name ?? "Test User",
      role: opts.role ?? "PREPARER",
      passwordHash: cachedHash,
      isActive: opts.active ?? true,
      ...(opts.mfaSecret ? { mfaSecretEnc: encryptField(opts.mfaSecret), mfaEnabledAt: new Date() } : {}),
    },
  });
}

export function staffCtx(user: { id: string; role: Role; name: string; email: string }): StaffContext {
  if (user.role === "CLIENT") throw new Error("not staff");
  return { kind: "staff", userId: user.id, role: user.role, name: user.name, email: user.email };
}

/** Pulls the one-time token out of a link like https://…/reset-password#token=XYZ */
export function tokenFromMail(text: string): string {
  const m = /#token=([A-Za-z0-9_-]+)/.exec(text);
  if (!m) throw new Error("no token in mail");
  return m[1]!;
}

// ───────────────────────── Phase 2 helpers ─────────────────────────

import type { ClientType } from "@/generated/prisma/enums";
import type { ClientContext } from "@/server/authz/guards";
import { gb } from "../../prisma/seed/jurisdictions/gb";
import { upsertJurisdiction } from "../../prisma/seed/jurisdictions";

let jurisdictionId: string | undefined;

/** The seeded GB jurisdiction (idempotent upsert from the real data file). */
export async function gbJurisdictionId(): Promise<string> {
  jurisdictionId ??= (await upsertJurisdiction(db, gb)).id;
  return jurisdictionId;
}

/** A random valid 10-digit UTR. */
export function randomUtr(): string {
  return String(Math.floor(1e9 + Math.random() * 9e9));
}

/** Unique marker to keep search assertions independent of other tests' data. */
export function uniq(prefix = "T"): string {
  return `${prefix}${randomUUID().slice(0, 8)}`;
}

/** Inserts a client directly (bypassing the service) for test setup. */
export async function makeClient(
  opts: {
    type?: ClientType;
    name?: string;
    status?: "ACTIVE" | "ARCHIVED";
    fiscalYearEnd?: { month: number; day: number };
  } = {},
) {
  const type = opts.type ?? "INDIVIDUAL";
  const name = opts.name ?? uniq("Client ");
  return db.client.create({
    data: {
      type,
      displayName: name,
      legalName: type === "INDIVIDUAL" ? null : name,
      firstName: type === "INDIVIDUAL" ? name : null,
      lastName: type === "INDIVIDUAL" ? "Test" : null,
      status: opts.status ?? "ACTIVE",
      fiscalYearEndMonth: opts.fiscalYearEnd?.month,
      fiscalYearEndDay: opts.fiscalYearEnd?.day,
      jurisdictionId: await gbJurisdictionId(),
    },
  });
}

/** A portal user linked to the given clients, plus its auth context. */
export async function makePortalUser(clientIds: string[]): Promise<ClientContext> {
  const user = await makeUser({ role: "CLIENT" });
  const granter = await makeUser({ role: "PARTNER" });
  await db.clientPortalAccess.createMany({
    data: clientIds.map((clientId) => ({ userId: user.id, clientId, grantedById: granter.id })),
  });
  return { kind: "client", userId: user.id, role: "CLIENT", name: user.name, email: user.email, clientIds };
}

export async function makeStaff(role: "PARTNER" | "PREPARER" | "ADMIN" = "PREPARER", name?: string) {
  return staffCtx(await makeUser({ role, name }));
}

/** ID of a seeded GB form type by code (SA100, CT600, SA800, SA900). */
export async function gbFormTypeId(code: string): Promise<string> {
  const jurisdictionId = await gbJurisdictionId();
  return (await db.taxFormType.findUniqueOrThrow({ where: { jurisdictionId_code: { jurisdictionId, code } } })).id;
}

// ───────────────────────── Phase 4 helpers ─────────────────────────

import { CreateEngagementSchema } from "@/features/engagements/schemas";
import { createEngagement } from "@/features/engagements/server/service";

/** A document category by code (reference data; upserted so tests don't depend on the seed). */
export async function categoryId(code = "OTHER"): Promise<string> {
  return (await db.documentCategory.upsert({ where: { code }, create: { code, name: code }, update: {} })).id;
}

/** A client with an SA100 2026 job, created through the service by (and assigned to) a fresh preparer. */
export async function makeJob(opts: { clientId?: string; staff?: StaffContext } = {}) {
  const staff = opts.staff ?? (await makeStaff("PREPARER"));
  const clientId = opts.clientId ?? (await makeClient()).id;
  const input = CreateEngagementSchema.parse({
    clientId,
    formTypeId: await gbFormTypeId("SA100"),
    taxYear: "2026",
    preparerId: staff.userId,
  });
  const { id } = await createEngagement(staff, input);
  return { id, clientId, staff };
}

export function pdfFile(name = "statement.pdf", extra = "") {
  return new File([`%PDF-1.7\n${extra}\n%%EOF`], name, { type: "application/pdf" });
}
