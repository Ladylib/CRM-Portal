import { execSync } from "node:child_process";

/**
 * Brings the test database (port 5433) up to the latest migrations before integration tests.
 * Non-destructive: tests create uniquely-named data and never depend on an empty database.
 * For a clean slate, restart the in-memory container: `docker compose restart postgres-test`.
 */
export default function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgresql://crm:crm@localhost:5433/crm_test";
  if (!/localhost:5433|postgres-test/.test(url)) {
    throw new Error("Refusing to migrate a database that is not the test database.");
  }
  execSync("pnpm exec prisma migrate deploy", {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: url },
  });
}
