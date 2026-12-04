import "server-only";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "../env";
import { s3 } from "./s3";

/** Presigned download URLs live this long (seconds). */
export const DOWNLOAD_URL_TTL_SECONDS = 60;

export type PutObjectInput = {
  key: string;
  body: Uint8Array;
  contentType: string;
  /** Original file name, for the download's Content-Disposition. Stored as object metadata, never in the key. */
  filename: string;
};

/** Object storage. Keys must contain IDs only (never names, emails or tax IDs). */
export interface ObjectStore {
  put(input: PutObjectInput): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  delete(key: string): Promise<void>;
  /** Short-lived URL a browser can download the object from. */
  presignGet(key: string, expiresInSeconds?: number): Promise<string>;
}

/** RFC 6266 attachment header with an ASCII fallback and the UTF-8 original name. */
export function contentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

class S3ObjectStore implements ObjectStore {
  constructor(private readonly bucket: string) {}

  async put({ key, body, contentType, filename }: PutObjectInput) {
    await s3().send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        // Set at upload so download URLs carry no file name (names can be personal).
        ContentDisposition: contentDisposition(filename),
        ServerSideEncryption: "AES256",
      }),
    );
  }

  async get(key: string) {
    const res = await s3().send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!res.Body) throw new Error("Empty object body");
    return res.Body.transformToByteArray();
  }

  async delete(key: string) {
    await s3().send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  presignGet(key: string, expiresInSeconds = DOWNLOAD_URL_TTL_SECONDS) {
    return getSignedUrl(s3(), new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
      expiresIn: expiresInSeconds,
    });
  }
}

/** In-process store for integration tests. Presigned URLs are fake but carry the same shape. */
export class MemoryObjectStore implements ObjectStore {
  readonly objects = new Map<string, PutObjectInput>();

  async put(input: PutObjectInput) {
    this.objects.set(input.key, { ...input, body: new Uint8Array(input.body) });
  }

  async get(key: string) {
    const o = this.objects.get(key);
    if (!o) throw new Error("NoSuchKey");
    return o.body;
  }

  async delete(key: string) {
    this.objects.delete(key);
  }

  async presignGet(key: string, expiresInSeconds = DOWNLOAD_URL_TTL_SECONDS) {
    if (!this.objects.has(key)) throw new Error("NoSuchKey");
    return `memory://${key}?X-Amz-Expires=${expiresInSeconds}`;
  }
}

let store: ObjectStore | undefined;

export function objectStore(): ObjectStore {
  store ??= env().STORAGE_DRIVER === "memory" ? new MemoryObjectStore() : new S3ObjectStore(env().S3_BUCKET);
  return store;
}

/**
 * Storage key for a document: organised by client / tax year / category, built from IDs and codes
 * only so that keys (which appear in logs and presigned URLs) never carry personal data.
 */
export function documentStorageKey(d: {
  clientId: string;
  taxYear: number | null;
  categoryCode: string;
  documentId: string;
}): string {
  const safe = (s: string) => {
    if (!/^[A-Za-z0-9_-]+$/.test(s)) throw new Error("Unsafe storage key segment");
    return s;
  };
  return [
    "clients",
    safe(d.clientId),
    d.taxYear === null ? "general" : String(d.taxYear),
    safe(d.categoryCode.toLowerCase()),
    safe(d.documentId),
  ].join("/");
}
