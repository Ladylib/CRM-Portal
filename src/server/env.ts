import { z } from "zod";

const base64Key = z.string().refine((v) => Buffer.from(v, "base64").length === 32, "must be 32 bytes, base64-encoded");

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.url(),
  DATABASE_URL: z.string().min(1),
  AUTH_SECRET: z.string().min(32),
  FIELD_ENCRYPTION_KEY: base64Key,
  BLIND_INDEX_KEY: base64Key,
  S3_ENDPOINT: z.url(),
  S3_REGION: z.string().default("us-east-1"),
  S3_BUCKET: z.string().min(1),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  /** "memory" keeps objects in-process (integration tests only); everything else uses S3. */
  STORAGE_DRIVER: z.enum(["s3", "memory"]).default("s3"),
  /** Integrations: only the stubs exist so far (see src/integrations). */
  VIRUS_SCANNER: z.enum(["stub"]).default("stub"),
  ESIGN_PROVIDER: z.enum(["stub"]).default("stub"),
  /** HMAC key the e-signature provider signs webhooks with. Webhooks are refused while unset. */
  ESIGN_WEBHOOK_SECRET: z.string().min(32).optional(),
  PAYMENTS_PROVIDER: z.enum(["stub"]).default("stub"),
  /** HMAC key the payment provider signs webhooks with. Webhooks are refused while unset. */
  PAYMENTS_WEBHOOK_SECRET: z.string().min(32).optional(),
  // Billing: shown on invoices. Tax is one rate per invoice (basis points: 2000 = 20%).
  FIRM_NAME: z.string().default("Demo Accountancy LLP"),
  /** Address lines separated by "|". */
  FIRM_ADDRESS: z.string().default("1 High Street|London|EC1A 1AA"),
  FIRM_TAX_NUMBER: z.string().optional(),
  BILLING_CURRENCY: z.string().length(3).default("GBP"),
  BILLING_TAX_LABEL: z.string().default("VAT"),
  BILLING_TAX_RATE_BPS: z.coerce.number().int().min(0).max(10_000).default(2000),
  BILLING_PAYMENT_TERMS_DAYS: z.coerce.number().int().min(0).max(365).default(30),
  SMTP_HOST: z.string().default("localhost"),
  SMTP_PORT: z.coerce.number().int().default(1025),
  MAIL_FROM: z.string().default("CRM Portal <no-reply@crm.localhost>"),
  // Firm's local timezone: decides what "today" is for overdue deadlines.
  FIRM_TIMEZONE: z.string().default("Europe/London"),
  LOG_LEVEL: z.enum(["silent", "fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | undefined;

/** Validated server environment. Throws on first access if misconfigured. */
export function env(): Env {
  if (!cached) {
    const parsed = EnvSchema.safeParse(process.env);
    if (!parsed.success) {
      // Report variable names only, never values.
      const names = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
      throw new Error(`Invalid environment configuration: ${names}`);
    }
    cached = parsed.data;
  }
  return cached;
}

/** Test helper: forget cached env after mutating process.env. */
export function resetEnvCache() {
  cached = undefined;
}
