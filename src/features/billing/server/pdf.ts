import "server-only";
import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { formatDate } from "@/lib/dates";
import { env } from "@/server/env";
import { formatMoney, INVOICE_STATUS_LABEL } from "../money";
import type { InvoiceDetail } from "./service";

// Characters the standard PDF fonts (WinAnsi) can draw beyond Latin-1.
const WIN_ANSI_EXTRA = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";

/** Standard fonts only encode WinAnsi: replace anything else so rendering never throws. */
export function toWinAnsi(text: string): string {
  let out = "";
  for (const ch of text.normalize("NFC")) {
    const code = ch.codePointAt(0)!;
    if (ch === "\t" || ch === "\n") out += " ";
    else if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || WIN_ANSI_EXTRA.includes(ch)) out += ch;
    else out += "?";
  }
  return out;
}

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 50;
const INK = rgb(0.1, 0.1, 0.12);
const MUTED = rgb(0.4, 0.4, 0.45);
const RULE = rgb(0.82, 0.82, 0.85);

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of toWinAnsi(text).split(/\s+/).filter(Boolean)) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= width) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    // Hard-break words longer than the column.
    let rest = word;
    while (font.widthOfTextAtSize(rest, size) > width && rest.length > 1) {
      let cut = rest.length - 1;
      while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), size) > width) cut--;
      lines.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    line = rest;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

/** Renders an invoice as a PDF (A4). Drafts carry a DRAFT watermark. */
export async function renderInvoicePdf(inv: InvoiceDetail): Promise<Uint8Array> {
  const cfg = env();
  const pdf = await PDFDocument.create();
  pdf.setTitle(toWinAnsi(inv.number ? `Invoice ${inv.number}` : "Draft invoice"));
  pdf.setAuthor(toWinAnsi(cfg.FIRM_NAME));
  pdf.setCreator("CRM Portal");
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const money = (c: number) => toWinAnsi(formatMoney(c, inv.currency));

  let page: PDFPage = pdf.addPage(A4);
  let y = A4[1] - MARGIN;
  const text = (
    s: string,
    x: number,
    opts: { font?: PDFFont; size?: number; color?: typeof INK; align?: "left" | "right" } = {},
  ) => {
    const font = opts.font ?? regular;
    const size = opts.size ?? 10;
    const str = toWinAnsi(s);
    const dx = opts.align === "right" ? font.widthOfTextAtSize(str, size) : 0;
    page.drawText(str, { x: x - dx, y, size, font, color: opts.color ?? INK });
  };
  const rule = () => {
    page.drawLine({ start: { x: MARGIN, y }, end: { x: A4[0] - MARGIN, y }, thickness: 0.6, color: RULE });
  };
  const right = A4[0] - MARGIN;
  const watermark = () => {
    if (inv.status === "DRAFT" || inv.status === "VOID") {
      page.drawText(inv.status === "DRAFT" ? "DRAFT" : "VOID", {
        x: 150,
        y: 330,
        size: 110,
        font: bold,
        color: rgb(0.92, 0.92, 0.94),
        rotate: degrees(35),
      });
    }
  };
  watermark();

  // Header: firm (left) and invoice meta (right).
  text(cfg.FIRM_NAME, MARGIN, { font: bold, size: 16 });
  text("INVOICE", right, { font: bold, size: 16, align: "right" });
  y -= 18;
  const firmLines = cfg.FIRM_ADDRESS.split("|")
    .map((s) => s.trim())
    .filter(Boolean);
  const meta: [string, string][] = [
    ["Invoice no.", inv.number ?? "Draft"],
    ["Issue date", inv.issueDate ? formatDate(inv.issueDate) : "Not issued"],
    ["Due date", inv.dueDate ? formatDate(inv.dueDate) : "On issue"],
    ["Status", INVOICE_STATUS_LABEL[inv.displayStatus]],
  ];
  const rows = Math.max(firmLines.length + (cfg.FIRM_TAX_NUMBER ? 1 : 0), meta.length);
  for (let i = 0; i < rows; i++) {
    if (i < firmLines.length) text(firmLines[i]!, MARGIN, { color: MUTED });
    else if (i === firmLines.length && cfg.FIRM_TAX_NUMBER)
      text(`${cfg.BILLING_TAX_LABEL} no. ${cfg.FIRM_TAX_NUMBER}`, MARGIN, { color: MUTED });
    if (meta[i]) {
      text(meta[i]![0], right - 120, { color: MUTED, align: "right" });
      text(meta[i]![1], right, { font: bold, align: "right" });
    }
    y -= 14;
  }

  // Bill to.
  y -= 16;
  text("Bill to", MARGIN, { color: MUTED, size: 9 });
  y -= 14;
  const c = inv.client;
  for (const l of [
    c.displayName,
    c.addressLine1,
    c.addressLine2,
    [c.city, c.region].filter(Boolean).join(", "),
    c.postalCode,
    c.country,
  ].filter((s): s is string => Boolean(s))) {
    text(l, MARGIN, l === c.displayName ? { font: bold } : {});
    y -= 14;
  }
  if (inv.engagement) {
    y -= 4;
    text(`Re: ${inv.engagement.name}`, MARGIN, { color: MUTED });
    y -= 14;
  }

  // Lines table.
  const cols = { desc: MARGIN, qty: 360, unit: 450, amount: right };
  const descWidth = cols.qty - 60 - cols.desc;
  const header = () => {
    y -= 14;
    text("Description", cols.desc, { font: bold, size: 9 });
    text("Qty", cols.qty, { font: bold, size: 9, align: "right" });
    text("Unit price", cols.unit, { font: bold, size: 9, align: "right" });
    text("Amount", cols.amount, { font: bold, size: 9, align: "right" });
    y -= 6;
    rule();
    y -= 14;
  };
  header();
  for (const line of inv.lines) {
    const wrapped = wrap(line.description, regular, 10, descWidth);
    if (y - wrapped.length * 13 < MARGIN + 120) {
      page = pdf.addPage(A4);
      y = A4[1] - MARGIN;
      watermark();
      header();
    }
    text(line.quantity, cols.qty, { align: "right" });
    text(money(line.unitPriceCents), cols.unit, { align: "right" });
    text(money(line.amountCents), cols.amount, { align: "right" });
    for (const w of wrapped) {
      text(w, cols.desc);
      y -= 13;
    }
    y -= 4;
  }
  rule();
  y -= 18;

  // Totals.
  const totalRow = (label: string, value: string, strong = false) => {
    text(label, cols.unit, { align: "right", color: strong ? INK : MUTED, font: strong ? bold : regular });
    text(value, cols.amount, { align: "right", font: strong ? bold : regular });
    y -= 16;
  };
  totalRow("Subtotal", money(inv.subtotalCents));
  totalRow(
    `${cfg.BILLING_TAX_LABEL} (${(inv.taxRateBps / 100).toFixed(2).replace(/\.?0+$/, "")}%)`,
    money(inv.taxCents),
  );
  totalRow("Total", money(inv.totalCents), true);
  if (inv.amountPaidCents > 0) {
    totalRow("Paid", money(inv.amountPaidCents));
    totalRow("Balance due", money(inv.outstandingCents), true);
  }

  if (inv.notes) {
    y -= 10;
    text("Notes", MARGIN, { color: MUTED, size: 9 });
    y -= 14;
    for (const l of wrap(inv.notes, regular, 10, right - MARGIN).slice(0, 12)) {
      text(l, MARGIN);
      y -= 13;
    }
  }

  // Footer on every page.
  for (const p of pdf.getPages()) {
    const footer = toWinAnsi(
      inv.status === "PAID"
        ? "Paid with thanks."
        : `Please pay by ${inv.dueDate ? formatDate(inv.dueDate) : "the due date"} via your client portal, quoting ${inv.number ?? "the invoice number"}.`,
    );
    p.drawText(footer, { x: MARGIN, y: MARGIN - 10, size: 8, font: regular, color: MUTED });
  }

  return pdf.save();
}
