import { describe, expect, it } from "vitest";
import { blindIndex, decryptField, encryptField, randomToken, safeEqual, sha256 } from ".";

describe("field encryption", () => {
  it("round-trips plaintext", () => {
    expect(decryptField(encryptField("1234567890"))).toBe("1234567890");
  });

  it("uses a random IV so equal plaintexts differ", () => {
    expect(encryptField("same")).not.toBe(encryptField("same"));
  });

  it("does not contain the plaintext", () => {
    expect(encryptField("1234567890")).not.toContain("1234567890");
  });

  it("rejects tampered ciphertext", () => {
    const [v, iv, tag, ct] = encryptField("secret value").split(":");
    const flipped = Buffer.from(ct!, "base64url");
    flipped[0] = flipped[0]! ^ 0xff;
    expect(() => decryptField([v, iv, tag, flipped.toString("base64url")].join(":"))).toThrow();
  });

  it("rejects unknown formats", () => {
    expect(() => decryptField("v0:a:b:c")).toThrow(/Unsupported/);
  });
});

describe("blind index", () => {
  it("is deterministic and normalises spacing/case", () => {
    expect(blindIndex("12345 67890")).toBe(blindIndex("1234567890"));
    expect(blindIndex("ab-12")).toBe(blindIndex("AB12"));
  });

  it("differs for different values and does not reveal input", () => {
    expect(blindIndex("1234567890")).not.toBe(blindIndex("1234567891"));
    expect(blindIndex("1234567890")).not.toContain("1234567890");
  });
});

describe("tokens", () => {
  it("are URL-safe and unique", () => {
    const a = randomToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(randomToken());
  });

  it("hash deterministically", () => {
    expect(sha256("x")).toBe(sha256("x"));
    expect(safeEqual(sha256("x"), sha256("x"))).toBe(true);
    expect(safeEqual(sha256("x"), sha256("y"))).toBe(false);
  });
});
