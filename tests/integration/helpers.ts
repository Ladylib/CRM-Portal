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
