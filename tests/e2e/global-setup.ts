import { execSync } from "node:child_process";

/** Reset and seed the test database before the e2e run. */
export default function globalSetup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgresql://crm:crm@localhost:5433/crm_test";
  if (!/localhost:5433|postgres-test/.test(url)) throw new Error("Refusing to reset a non-test database.");
  const env = { ...process.env, DATABASE_URL: url };
  execSync("pnpm exec prisma migrate reset --force", { stdio: "inherit", env });
  execSync("pnpm exec tsx prisma/seed/index.ts", { stdio: "inherit", env });
}
