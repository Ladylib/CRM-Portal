import pino from "pino";

/**
 * Structured logger. Sensitive keys are redacted wherever they appear (top level or one level
 * deep). Still: never log request bodies, tokens, tax IDs or file names.
 */
const SENSITIVE = [
  "password",
  "passwordHash",
  "newPassword",
  "token",
  "otp",
  "code",
  "recoveryCode",
  "mfaSecret",
  "mfaSecretEnc",
  "taxId",
  "taxIdEnc",
  "authorization",
  "cookie",
  "secret",
];

export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  redact: {
    paths: [...SENSITIVE, ...SENSITIVE.map((k) => `*.${k}`), "req.headers.cookie", "req.headers.authorization"],
    censor: "[REDACTED]",
  },
  base: undefined,
});
