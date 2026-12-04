import { execSync } from "node:child_process";

/** Resets the test database (port 5433) to the latest migrations before integration tests. */
export default function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgresql://crm:crm@localhost:5433/crm_test";
  if (!/localhost:5433|postgres-test/.test(url)) {
    throw new Error("Refusing to reset a database that is not the test database.");
  }
  execSync("pnpm exec prisma migrate reset --force", {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: url },
  });
}
