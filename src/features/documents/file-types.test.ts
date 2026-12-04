import { describe, expect, it } from "vitest";
import { checkUpload, MAX_UPLOAD_BYTES, sanitizeFilename } from "./file-types";

const PDF = new TextEncoder().encode("%PDF-1.7\n...");
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const EXE = new Uint8Array([0x4d, 0x5a, 0x90, 0x00]);

describe("checkUpload", () => {
  it("accepts a PDF whose content matches and reports the canonical type", () => {
    expect(checkUpload({ name: "P60 2026.PDF", size: 100, head: PDF })).toEqual({
      ok: true,
      mimeType: "application/pdf",
      filename: "P60 2026.PDF",
    });
  });

  it("rejects a renamed executable", () => {
    const r = checkUpload({ name: "invoice.pdf", size: 100, head: EXE });
    expect(r).toEqual({ ok: false, error: "This file doesn't look like a PDF file." });
  });

  it("rejects disallowed extensions, empty and oversized files", () => {
    expect(checkUpload({ name: "run.exe", size: 100, head: EXE }).ok).toBe(false);
    expect(checkUpload({ name: "noext", size: 100, head: PDF }).ok).toBe(false);
    expect(checkUpload({ name: "a.pdf", size: 0, head: new Uint8Array() })).toMatchObject({
      error: "The file is empty.",
    });
    expect(checkUpload({ name: "a.pdf", size: MAX_UPLOAD_BYTES + 1, head: PDF })).toMatchObject({ ok: false });
  });

  it("checks images and text by content", () => {
    expect(checkUpload({ name: "scan.png", size: 10, head: PNG })).toMatchObject({ mimeType: "image/png" });
    expect(checkUpload({ name: "scan.jpg", size: 10, head: PNG }).ok).toBe(false);
    const csv = new TextEncoder().encode("date,amount\n2026-01-01,£12.50\n");
    expect(checkUpload({ name: "bank.csv", size: csv.length, head: csv })).toMatchObject({ mimeType: "text/csv" });
    expect(checkUpload({ name: "bank.csv", size: 4, head: EXE }).ok).toBe(false);
  });
});

describe("sanitizeFilename", () => {
  it("strips paths, control characters and leading dots", () => {
    expect(sanitizeFilename("C:\\Users\\me\\Docs\\p60.pdf")).toBe("p60.pdf");
    expect(sanitizeFilename("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFilename("a\u0000b\nc<>.pdf")).toBe("abc.pdf");
    expect(sanitizeFilename("...hidden.pdf")).toBe("hidden.pdf");
    expect(sanitizeFilename("   ")).toBe("document");
  });

  it("shortens long names but keeps the extension", () => {
    const long = `${"x".repeat(300)}.pdf`;
    const s = sanitizeFilename(long);
    expect(s.length).toBeLessThanOrEqual(150);
    expect(s.endsWith(".pdf")).toBe(true);
  });
});
