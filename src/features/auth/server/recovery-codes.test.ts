import { describe, expect, it } from "vitest";
import { generateRecoveryCodes, hashRecoveryCode, looksLikeRecoveryCode } from "./recovery-codes";

describe("recovery codes", () => {
  it("generates 10 unique XXXXX-XXXXX codes without ambiguous characters", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) {
      expect(c).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
      expect(c).not.toMatch(/[01OI]/);
    }
  });

  it("hashes independent of case, spaces and dashes", () => {
    expect(hashRecoveryCode("abcde-fghjk")).toBe(hashRecoveryCode("ABCDE FGHJK"));
    expect(hashRecoveryCode("ABCDEFGHJK")).not.toBe(hashRecoveryCode("ABCDEFGHJM"));
  });

  it("distinguishes recovery codes from TOTP codes", () => {
    expect(looksLikeRecoveryCode("ABCDE-FGHJK")).toBe(true);
    expect(looksLikeRecoveryCode("123456")).toBe(false);
  });
});
