import { generateSecret, generateSync, generateURI, verifySync } from "otplib";

export const TOTP_ISSUER = "CRM Portal";

export function createTotpSecret(): string {
  return generateSecret();
}

export function totpUri(secret: string, accountLabel: string): string {
  return generateURI({ issuer: TOTP_ISSUER, label: accountLabel, secret });
}

/** For tests and the e2e helper only. */
export function currentTotp(secret: string): string {
  return generateSync({ secret });
}

/**
 * Verify a 6-digit TOTP code allowing ±1 step of clock drift. Rejects any code whose time-step
 * is not newer than `lastUsedStep` (replay protection). Returns the accepted step.
 */
export function checkTotp(
  secret: string,
  token: string,
  lastUsedStep: number | null,
): { valid: true; step: number } | { valid: false } {
  if (!/^\d{6}$/.test(token)) return { valid: false };
  const result = verifySync({ secret, token, epochTolerance: 30 });
  if (!result.valid) return { valid: false };
  const step =
    "timeStep" in result && typeof result.timeStep === "number"
      ? result.timeStep
      : Math.floor(Date.now() / 1000 / 30) + ("delta" in result ? Number(result.delta) : 0);
  if (lastUsedStep !== null && step <= lastUsedStep) return { valid: false };
  return { valid: true, step };
}
