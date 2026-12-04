import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../src/generated/prisma/client";
import { seedDemo } from "./demo";
import { JURISDICTIONS, upsertJurisdiction } from "./jurisdictions";

async function main() {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
  try {
    const seeded = [];
    for (const j of JURISDICTIONS) seeded.push(await upsertJurisdiction(db, j));
    console.log(`Seeded jurisdictions: ${seeded.map((j) => j.code).join(", ")}`);

    if (process.env.SEED_DEMO !== "false") {
      const password = process.env.SEED_PASSWORD;
      if (!password) throw new Error("SEED_PASSWORD is required to seed demo users");
      const gb = seeded.find((j) => j.code === "GB")!;
      const { users } = await seedDemo(db, {
        password,
        totpSecret: process.env.E2E_TOTP_SECRET,
        jurisdictionId: gb.id,
      });
      console.log(`Seeded demo users: ${[...users.keys()].join(", ")}`);
    }
  } finally {
    await db.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
