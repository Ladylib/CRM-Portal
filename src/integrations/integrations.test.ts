import { describe, expect, it } from "vitest";
import { contentDisposition, documentStorageKey, MemoryObjectStore } from "@/server/storage";
import { StubEsignProvider, STUB_SIGNATURE_HEADER } from "./esign/stub";
import { EICAR_TEST_STRING, StubVirusScanner } from "./virus-scan/stub";

describe("stub virus scanner", () => {
  const scanner = new StubVirusScanner();

  it("passes ordinary files and flags the EICAR test file", async () => {
    expect(await scanner.scan({ bytes: new TextEncoder().encode("%PDF-1.7 hello") })).toEqual({ status: "CLEAN" });
    expect(await scanner.scan({ bytes: new TextEncoder().encode(`junk ${EICAR_TEST_STRING} junk`) })).toEqual({
      status: "INFECTED",
      signature: "EICAR-Test-File",
    });
  });
});

describe("stub e-signature webhooks", () => {
  const provider = new StubEsignProvider(() => "a-test-secret-that-is-long-enough-123456");
  const event = {
    eventId: "evt_1",
    providerRef: "stub_1",
    type: "SIGNED" as const,
    occurredAt: new Date("2026-12-01T10:00:00Z"),
  };

  it("round-trips a correctly signed delivery", () => {
    const { body, headers } = provider.webhook([event]);
    expect(provider.parseWebhook(body, new Headers(headers))).toEqual([event]);
  });

  it("rejects missing or wrong signatures and tampered bodies", () => {
    const { body, headers } = provider.webhook([event]);
    expect(provider.parseWebhook(body, new Headers())).toBeNull();
    expect(provider.parseWebhook(body, new Headers({ [STUB_SIGNATURE_HEADER]: "sha256=00" }))).toBeNull();
    expect(provider.parseWebhook(body.replace("SIGNED", "VOIDED"), new Headers(headers))).toBeNull();
    const other = new StubEsignProvider(() => "another-secret-that-is-long-enough-9876543");
    expect(other.parseWebhook(body, new Headers(headers))).toBeNull();
  });

  it("refuses everything when no secret is configured", () => {
    const { body, headers } = provider.webhook([event]);
    expect(new StubEsignProvider(() => undefined).parseWebhook(body, new Headers(headers))).toBeNull();
  });

  it("rejects authentic but malformed bodies", () => {
    const body = JSON.stringify({ events: [{ id: "x", envelopeId: "y", event: "EXPLODED", occurredAt: "now" }] });
    expect(provider.parseWebhook(body, new Headers({ [STUB_SIGNATURE_HEADER]: provider.sign(body) }))).toBeNull();
  });
});

describe("storage", () => {
  it("builds keys from IDs only, organised by client / year / category", () => {
    expect(documentStorageKey({ clientId: "c1", taxYear: 2026, categoryCode: "BANK", documentId: "d1" })).toBe(
      "clients/c1/2026/bank/d1",
    );
    expect(documentStorageKey({ clientId: "c1", taxYear: null, categoryCode: "OTHER", documentId: "d1" })).toBe(
      "clients/c1/general/other/d1",
    );
    expect(() =>
      documentStorageKey({ clientId: "../x", taxYear: null, categoryCode: "OTHER", documentId: "d1" }),
    ).toThrow();
  });

  it("encodes non-ASCII names in Content-Disposition", () => {
    expect(contentDisposition('Bank "statement" £.pdf')).toBe(
      `attachment; filename="Bank _statement_ _.pdf"; filename*=UTF-8''Bank%20%22statement%22%20%C2%A3.pdf`,
    );
  });

  it("memory store round-trips and presigns with a 60s expiry", async () => {
    const store = new MemoryObjectStore();
    await store.put({ key: "k", body: new Uint8Array([1, 2]), contentType: "application/pdf", filename: "a.pdf" });
    expect([...(await store.get("k"))]).toEqual([1, 2]);
    expect(await store.presignGet("k")).toContain("X-Amz-Expires=60");
    await store.delete("k");
    await expect(store.get("k")).rejects.toThrow();
  });
});
