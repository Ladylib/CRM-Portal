import { describe, expect, it } from "vitest";
import { checkTotp, createTotpSecret, currentTotp, totpUri } from "./totp";

describe("TOTP", () => {
  const secret = createTotpSecret();

  it("accepts the current code and reports its time-step", () => {
    const result = checkTotp(secret, currentTotp(secret), null);
    expect(result.valid).toBe(true);
    if (result.valid) expect(result.step).toBe(Math.floor(Date.now() / 30_000));
  });

  it("rejects a replayed code (step not newer than last used)", () => {
    const code = currentTotp(secret);
    const first = checkTotp(secret, code, null);
    expect(first.valid).toBe(true);
    if (first.valid) expect(checkTotp(secret, code, first.step).valid).toBe(false);
  });

  it("rejects wrong and malformed codes", () => {
    const wrong = String((Number(currentTotp(secret)) + 1) % 1_000_000).padStart(6, "0");
    expect(checkTotp(secret, wrong, null).valid).toBe(false);
    expect(checkTotp(secret, "12345", null).valid).toBe(false);
    expect(checkTotp(secret, "abcdef", null).valid).toBe(false);
  });

  it("rejects a code generated for a different secret", () => {
    expect(checkTotp(createTotpSecret(), currentTotp(secret), null).valid).toBe(false);
  });

  it("builds an otpauth URI with issuer and label", () => {
    const uri = totpUri(secret, "pat@demo.test");
    expect(uri).toMatch(/^otpauth:\/\/totp\//);
    expect(uri).toContain("issuer=CRM");
  });
});
