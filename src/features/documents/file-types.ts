/**
 * Upload rules. The declared MIME type and extension are not trusted: the file's first bytes
 * must match the type too, so a renamed executable can't pass as a PDF.
 */

/** Largest accepted upload. Keep below the server action / proxy body limits in next.config.ts. */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_UPLOAD_LABEL = "10 MB";

type Kind = {
  mime: string;
  extensions: readonly string[];
  label: string;
  /** Returns true when the content looks like this type. */
  sniff: (b: Uint8Array) => boolean;
};

const startsWith = (b: Uint8Array, sig: readonly number[], offset = 0) =>
  b.length >= offset + sig.length && sig.every((v, i) => b[offset + i] === v);

const ZIP = [0x50, 0x4b, 0x03, 0x04];
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/** Text formats: no NUL bytes and valid UTF-8 in the first 8 KB. */
function looksLikeText(b: Uint8Array): boolean {
  const head = b.subarray(0, 8192);
  if (head.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(head.length === b.length ? head : trimPartialUtf8(head));
    return true;
  } catch {
    return false;
  }
}

/** Drops a multi-byte sequence cut off by the 8 KB window. */
function trimPartialUtf8(b: Uint8Array): Uint8Array {
  let end = b.length;
  for (let i = 1; i <= 3 && end - i >= 0; i++) {
    const byte = b[end - i]!;
    if ((byte & 0xc0) === 0x80) continue; // continuation byte
    if (byte >= 0xc0) end -= i; // lead byte of an incomplete sequence
    break;
  }
  return b.subarray(0, end);
}

export const ALLOWED_FILE_KINDS: readonly Kind[] = [
  {
    mime: "application/pdf",
    extensions: ["pdf"],
    label: "PDF",
    sniff: (b) => startsWith(b, [0x25, 0x50, 0x44, 0x46, 0x2d]),
  },
  { mime: "image/jpeg", extensions: ["jpg", "jpeg"], label: "JPEG", sniff: (b) => startsWith(b, [0xff, 0xd8, 0xff]) },
  {
    mime: "image/png",
    extensions: ["png"],
    label: "PNG",
    sniff: (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  {
    mime: "image/heic",
    extensions: ["heic"],
    label: "HEIC",
    sniff: (b) => startsWith(b, [0x66, 0x74, 0x79, 0x70], 4), // "ftyp" box
  },
  {
    mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    extensions: ["xlsx"],
    label: "Excel",
    sniff: (b) => startsWith(b, ZIP),
  },
  { mime: "application/vnd.ms-excel", extensions: ["xls"], label: "Excel", sniff: (b) => startsWith(b, OLE) },
  {
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    extensions: ["docx"],
    label: "Word",
    sniff: (b) => startsWith(b, ZIP),
  },
  { mime: "application/msword", extensions: ["doc"], label: "Word", sniff: (b) => startsWith(b, OLE) },
  { mime: "text/csv", extensions: ["csv"], label: "CSV", sniff: looksLikeText },
  { mime: "text/plain", extensions: ["txt"], label: "Text", sniff: looksLikeText },
];

/** For the file input's `accept` attribute. */
export const ACCEPT_ATTRIBUTE = ALLOWED_FILE_KINDS.flatMap((k) => k.extensions.map((e) => `.${e}`)).join(",");
export const ALLOWED_TYPES_LABEL = "PDF, JPEG, PNG, HEIC, Excel, Word, CSV or text";

export function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot < 0 ? "" : filename.slice(dot + 1).toLowerCase();
}

/**
 * File names are shown to people and used in Content-Disposition: strip paths, control
 * characters and anything risky, and keep them short.
 */
export function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const safe = cleaned.replace(/^\.+/, "");
  if (!safe) return "document";
  if (safe.length <= 150) return safe;
  const ext = extensionOf(safe);
  return ext && ext.length < 10 ? `${safe.slice(0, 140 - ext.length)}….${ext}` : safe.slice(0, 150);
}

export type FileCheck = { ok: true; mimeType: string; filename: string } | { ok: false; error: string };

/** Validates name, size and content. The stored MIME type comes from the matched kind, not the browser. */
export function checkUpload(file: { name: string; size: number; head: Uint8Array }): FileCheck {
  if (file.size === 0) return { ok: false, error: "The file is empty." };
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, error: `Files can be at most ${MAX_UPLOAD_LABEL}.` };
  const filename = sanitizeFilename(file.name);
  const ext = extensionOf(filename);
  const kind = ALLOWED_FILE_KINDS.find((k) => k.extensions.includes(ext));
  if (!kind) return { ok: false, error: `Upload a ${ALLOWED_TYPES_LABEL} file.` };
  if (!kind.sniff(file.head)) return { ok: false, error: `This file doesn't look like a ${kind.label} file.` };
  return { ok: true, mimeType: kind.mime, filename };
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
