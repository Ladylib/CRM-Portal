import type { PrismaClient } from "../../src/generated/prisma/client";
import type { ClientType, Role } from "../../src/generated/prisma/enums";
import { hashPassword } from "../../src/features/auth/server/password";
import { blindIndex, encryptField } from "../../src/server/crypto";

/**
 * Demo users and clients for local development. All passwords = SEED_PASSWORD (.env).
 * partner@demo.test has MFA pre-enrolled with E2E_TOTP_SECRET (for e2e tests / quick dev login);
 * other staff enrol MFA on first sign-in.
 */
export const DEMO_USERS: Array<{ email: string; name: string; role: Role; mfa?: boolean }> = [
  { email: "partner@demo.test", name: "Pat Partner", role: "PARTNER", mfa: true },
  { email: "preparer@demo.test", name: "Priya Preparer", role: "PREPARER" },
  { email: "admin@demo.test", name: "Alex Admin", role: "ADMIN" },
  { email: "client.smith@demo.test", name: "John Smith", role: "CLIENT" },
  { email: "client.jones@demo.test", name: "Morgan Jones", role: "CLIENT" },
];

type DemoClient = {
  displayName: string;
  type: ClientType;
  taxId: string;
  firstName?: string;
  lastName?: string;
  legalName?: string;
  fiscalYearEnd?: { month: number; day: number };
  email?: string;
  portalUsers: string[];
  tags?: string[];
};

const DEMO_CLIENTS: DemoClient[] = [
  { displayName: "John Smith", type: "INDIVIDUAL", taxId: "1234567890", firstName: "John", lastName: "Smith", email: "client.smith@demo.test", portalUsers: ["client.smith@demo.test"], tags: ["VIP"] },
  { displayName: "Jane Smith", type: "INDIVIDUAL", taxId: "2345678901", firstName: "Jane", lastName: "Smith", portalUsers: [] },
  { displayName: "Smith Trading Ltd", type: "COMPANY", taxId: "3456789012", legalName: "Smith Trading Limited", fiscalYearEnd: { month: 3, day: 31 }, portalUsers: ["client.smith@demo.test"] },
  { displayName: "Jones Family Trust", type: "TRUST", taxId: "4567890123", legalName: "The Jones Family Trust", portalUsers: ["client.jones@demo.test"], tags: ["New client 2026"] },
  { displayName: "Patel & Co LLP", type: "PARTNERSHIP", taxId: "5678901234", legalName: "Patel & Co LLP", portalUsers: [] },
];

const DOCUMENT_CATEGORIES = [
  ["ID", "Identity documents"],
  ["EMPLOYMENT", "Employment income (P60, P45, P11D)"],
  ["BANK", "Bank and interest statements"],
  ["DIVIDENDS", "Dividend vouchers"],
  ["PROPERTY", "Rental property income and expenses"],
  ["PENSION", "Pension contributions and income"],
  ["ACCOUNTS", "Business accounts and records"],
  ["CORRESPONDENCE", "Tax authority correspondence"],
  ["SIGNED", "Signed returns and engagement letters"],
  ["OTHER", "Other"],
] as const;

export async function seedDemo(db: PrismaClient, opts: { password: string; totpSecret?: string; jurisdictionId: string }) {
  const passwordHash = await hashPassword(opts.password);
  const users = new Map<string, string>();

  for (const u of DEMO_USERS) {
    const mfa = u.mfa && opts.totpSecret ? { mfaSecretEnc: encryptField(opts.totpSecret), mfaEnabledAt: new Date() } : {};
    const user = await db.user.upsert({
      where: { email: u.email },
      create: { email: u.email, name: u.name, role: u.role, passwordHash, ...mfa },
      update: { name: u.name, role: u.role, passwordHash, isActive: true, failedLogins: 0, lockedUntil: null, mfaLastUsedStep: null, ...mfa },
    });
    users.set(u.email, user.id);
  }

  for (const [i, [code, name]] of DOCUMENT_CATEGORIES.entries()) {
    await db.documentCategory.upsert({ where: { code }, create: { code, name, sortOrder: i }, update: { name, sortOrder: i } });
  }

  const partnerId = users.get("partner@demo.test")!;
  const clientIds = new Map<string, string>();

  for (const c of DEMO_CLIENTS) {
    const existing = await db.client.findFirst({ where: { displayName: c.displayName } });
    const data = {
      type: c.type,
      displayName: c.displayName,
      firstName: c.firstName,
      lastName: c.lastName,
      legalName: c.legalName,
      email: c.email,
      jurisdictionId: opts.jurisdictionId,
      fiscalYearEndMonth: c.fiscalYearEnd?.month,
      fiscalYearEndDay: c.fiscalYearEnd?.day,
      taxIdEnc: encryptField(c.taxId),
      taxIdLast4: c.taxId.slice(-4),
      taxIdHash: blindIndex(c.taxId),
      managerId: partnerId,
      country: "GB",
    };
    const client = existing
      ? await db.client.update({ where: { id: existing.id }, data })
      : await db.client.create({ data });
    clientIds.set(c.displayName, client.id);

    for (const email of c.portalUsers) {
      const userId = users.get(email)!;
      await db.clientPortalAccess.upsert({
        where: { userId_clientId: { userId, clientId: client.id } },
        create: { userId, clientId: client.id, grantedById: partnerId },
        update: {},
      });
    }

    for (const tagName of c.tags ?? []) {
      const tag = await db.tag.upsert({ where: { name: tagName }, create: { name: tagName }, update: {} });
      await db.clientTag.upsert({
        where: { clientId_tagId: { clientId: client.id, tagId: tag.id } },
        create: { clientId: client.id, tagId: tag.id },
        update: {},
      });
    }
  }

  const rel = async (from: string, to: string, type: "SPOUSE" | "DIRECTOR") => {
    const fromClientId = clientIds.get(from)!;
    const toClientId = clientIds.get(to)!;
    await db.clientRelationship.upsert({
      where: { fromClientId_toClientId_type: { fromClientId, toClientId, type } },
      create: { fromClientId, toClientId, type },
      update: {},
    });
  };
  await rel("John Smith", "Jane Smith", "SPOUSE");
  await rel("John Smith", "Smith Trading Ltd", "DIRECTOR");

  return { users, clientIds };
}
