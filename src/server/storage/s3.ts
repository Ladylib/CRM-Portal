import {
  CreateBucketCommand,
  GetBucketEncryptionCommand,
  HeadBucketCommand,
  PutBucketEncryptionCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { env } from "../env";

let client: S3Client | undefined;

export function s3(): S3Client {
  client ??= new S3Client({
    endpoint: env().S3_ENDPOINT,
    region: env().S3_REGION,
    forcePathStyle: true, // MinIO
    credentials: { accessKeyId: env().S3_ACCESS_KEY_ID, secretAccessKey: env().S3_SECRET_ACCESS_KEY },
  });
  return client;
}

/**
 * Idempotently create the documents bucket and enforce SSE-S3 default encryption.
 * Buckets are private by default (no bucket policy is ever attached).
 */
export async function ensureBucket(bucket = env().S3_BUCKET): Promise<{ created: boolean; encryption: string }> {
  let created = false;
  try {
    await s3().send(new HeadBucketCommand({ Bucket: bucket }));
  } catch {
    await s3().send(new CreateBucketCommand({ Bucket: bucket }));
    created = true;
  }
  await s3().send(
    new PutBucketEncryptionCommand({
      Bucket: bucket,
      ServerSideEncryptionConfiguration: {
        Rules: [{ ApplyServerSideEncryptionByDefault: { SSEAlgorithm: "AES256" } }],
      },
    }),
  );
  const enc = await s3().send(new GetBucketEncryptionCommand({ Bucket: bucket }));
  const algo = enc.ServerSideEncryptionConfiguration?.Rules?.[0]?.ApplyServerSideEncryptionByDefault?.SSEAlgorithm;
  if (algo !== "AES256") throw new Error("Bucket default encryption could not be enforced");
  return { created, encryption: algo };
}
