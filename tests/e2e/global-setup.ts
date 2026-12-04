import { execSync } from "node:child_process";

/**
 * Migrate and (idempotently) seed the test database before the e2e run. The seed resets demo
 * users' passwords, lockouts and MFA replay state, so runs are repeatable without a DB reset.
 */
export default function globalSetup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgresql://crm:crm@localhost:5433/crm_test";
  if (!/localhost:5433|postgres-test/.test(url)) throw new Error("Refusing to touch a non-test database.");
  const env = { ...process.env, DATABASE_URL: url };
  execSync("pnpm exec prisma migrate deploy", { stdio: "inherit", env });
  execSync("pnpm exec tsx prisma/seed/index.ts", { stdio: "inherit", env });
}
