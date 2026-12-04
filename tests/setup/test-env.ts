// Deterministic, test-only configuration. Integration tests point DATABASE_URL at the
// throwaway postgres-test container (port 5433), never the dev database.
const TEST_DB = process.env.TEST_DATABASE_URL ?? "postgresql://crm:crm@localhost:5433/crm_test";

Object.assign(process.env, {
  NODE_ENV: "test",
  APP_URL: "http://localhost:3100",
  DATABASE_URL: TEST_DB,
  AUTH_SECRET: "test-auth-secret-0123456789abcdefghijklmnop",
  FIELD_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  BLIND_INDEX_KEY: Buffer.alloc(32, 2).toString("base64"),
  S3_ENDPOINT: "http://localhost:9000",
  S3_BUCKET: "crm-documents-test",
  S3_ACCESS_KEY_ID: "test",
  S3_SECRET_ACCESS_KEY: "test",
  STORAGE_DRIVER: "memory",
  ESIGN_WEBHOOK_SECRET: "test-esign-webhook-secret-0123456789abcdef",
  PAYMENTS_WEBHOOK_SECRET: "test-payments-webhook-secret-0123456789abc",
  LOG_LEVEL: "silent",
});
