import "dotenv/config";
import { ensureBucket } from "../src/server/storage/s3";

/** Create the documents bucket with default encryption. Retries while MinIO starts up. */
async function main() {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await ensureBucket();
      console.log(`Storage ready (bucket ${r.created ? "created" : "exists"}, default encryption ${r.encryption}).`);
      return;
    } catch (err) {
      if (attempt >= 15) throw err;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

main().catch((err) => {
  console.error("Storage init failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
