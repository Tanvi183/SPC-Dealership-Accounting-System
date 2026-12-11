import { INVOICE_MIN_ROWS, type InvoiceView } from "@/lib/invoice";
import { LOGO_JPEG } from "@/lib/logo-data";
/**
 * Minimal dependency-free PDF writer (same spirit as xlsx.ts): A4 pages, the built-in Helvetica
 * fonts (no embedding), text, lines and filled rectangles. Enough for report tables and invoices
 * that open anywhere and print cleanly.
 *
 * The built-in fonts only cover Latin text, so other characters are replaced: the taka sign
 * becomes "Tk", typographic dashes and quotes become plain ones, anything else becomes "?".
 */

// Helvetica advance widths (1/1000 em) for ASCII 32..126, used to align and truncate text.
const W = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584,
  584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
  667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278,
  556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

export function pdfSafe(input: string): string {
  return input
    .replace(/৳/g, "Tk ")
    .replace(/[–—−]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[·•]/g, "-")
    .replace(/…/g, "...")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[^\x20-\x7e]/g, "?");
}

export function textWidth(text: string, size: number, bold = false): number {
  let w = 0;
  for (const ch of pdfSafe(text)) w += W[ch.charCodeAt(0) - 32] ?? 556;
  return (w / 1000) * size * (bold ? 1.06 : 1);
}

/** Shortens text with "..." so it fits in maxWidth. */
export function fitText(text: string, maxWidth: number, size: number, bold = false): string {
  const safe = pdfSafe(text);
  if (textWidth(safe, size, bold) <= maxWidth) return safe;
  let s = safe;
  while (s.length > 1 && textWidth(`${s}...`, size, bold) > maxWidth) s = s.slice(0, -1);
  return `${s}...`;
}

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
const num = (n: number) => (Math.round(n * 100) / 100).toString();

export type Rgb = [number, number, number];

export interface Page {
  ops: string[];
}

export class PdfDoc {
  readonly width: number;
  readonly height: number;
  pages: Page[] = [];
  private logoUsed = false;

  constructor(options: { landscape?: boolean } = {}) {
    this.width = options.landscape ? 842 : 595;
    this.height = options.landscape ? 595 : 842;
  }

  addPage(): Page {
    const page = { ops: [] as string[] };
    this.pages.push(page);
    return page;
  }

  private target: number | null = null;

  private get page(): Page {
    if (this.target !== null && this.pages[this.target]) return this.pages[this.target]!;
    return this.pages[this.pages.length - 1] ?? this.addPage();
  }

  /** Draws on an earlier page (e.g. footers once the page count is known). */
  onPage(index: number, draw: () => void): void {
    this.target = index;
    try {
      draw();
    } finally {
      this.target = null;
    }
  }

  /** y is measured from the TOP of the page. align "right" treats x as the right edge. */
  text(x: number, y: number, text: string, opts: { size?: number; bold?: boolean; align?: "left" | "right" | "center"; gray?: number; rgb?: Rgb } = {}): void {
    const size = opts.size ?? 9;
    const safe = pdfSafe(text);
    const w = textWidth(safe, size, opts.bold);
    const left = opts.align === "right" ? x - w : opts.align === "center" ? x - w / 2 : x;
    const fill = opts.rgb ? `${opts.rgb.map(num).join(" ")} rg` : `${opts.gray ?? 0} g`;
    this.page.ops.push(`BT ${fill} /${opts.bold ? "F2" : "F1"} ${size} Tf ${num(left)} ${num(this.height - y)} Td (${esc(safe)}) Tj ET`);
  }

  line(x1: number, y1: number, x2: number, y2: number, opts: { width?: number; gray?: number } = {}): void {
    this.page.ops.push(`${opts.gray ?? 0.8} G ${opts.width ?? 0.5} w ${num(x1)} ${num(this.height - y1)} m ${num(x2)} ${num(this.height - y2)} l S`);
  }

  /** Draws the business logo (an embedded JPEG). y is measured from the top, like text. */
  logo(x: number, y: number, size: number): void {
    this.logoUsed = true;
    this.page.ops.push(`q ${num(size)} 0 0 ${num(size)} ${num(x)} ${num(this.height - y - size)} cm /Im1 Do Q`);
  }

  /** Filled rectangle; gray level (0 black, 1 white) or an RGB colour (0-1 each). */
  rect(x: number, y: number, w: number, h: number, fill: number | Rgb): void {
    const f = typeof fill === "number" ? `${fill} g` : `${fill.map(num).join(" ")} rg`;
    this.page.ops.push(`${f} ${num(x)} ${num(this.height - y - h)} ${num(w)} ${num(h)} re f 0 g`);
  }

  /** Outlined rectangle. */
  box(x: number, y: number, w: number, h: number, opts: { gray?: number; width?: number } = {}): void {
    this.page.ops.push(`${opts.gray ?? 0.82} G ${opts.width ?? 0.6} w ${num(x)} ${num(this.height - y - h)} ${num(w)} ${num(h)} re S`);
  }

  /** Writes "Page n of N" at the bottom of every page. Call once, after all content is added. */
  addPageNumbers(label = ""): void {
    const total = this.pages.length;
    this.pages.forEach((p, i) => {
      p.ops.push(
        `BT 0.45 g /F1 8 Tf ${num(this.width - 36 - textWidth(`Page ${i + 1} of ${total}`, 8))} 22 Td (${esc(`Page ${i + 1} of ${total}`)}) Tj ET`,
        ...(label ? [`BT 0.45 g /F1 8 Tf 36 22 Td (${esc(pdfSafe(label))}) Tj ET`] : [])
      );
    });
  }

  build(): Uint8Array {
    if (this.pages.length === 0) this.addPage();
    const objects: string[] = [];
    // 1 catalog, 2 pages, 3 regular font, 4 bold font, then (page, content) pairs.
    const pageIds = this.pages.map((_, i) => 5 + i * 2);
    objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
    objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${this.pages.length} >>`;
    objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
    objects[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";
    // The logo image object comes after the page objects.
    const logoId = 5 + this.pages.length * 2;
    const xobject = this.logoUsed ? `/XObject << /Im1 ${logoId} 0 R >> ` : "";
    this.pages.forEach((p, i) => {
      const pid = 5 + i * 2;
      const stream = p.ops.join("\n");
      objects[pid] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.width} ${this.height}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> ${xobject}>> /Contents ${pid + 1} 0 R >>`;
      objects[pid + 1] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
    });

    if (this.logoUsed) {
      // One byte per character (see the end of build), so the raw JPEG bytes are written as they are.
      const jpeg = Buffer.from(LOGO_JPEG.base64, "base64").toString("latin1");
      objects[logoId] = `<< /Type /XObject /Subtype /Image /Width ${LOGO_JPEG.width} /Height ${LOGO_JPEG.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n${jpeg}\nendstream`;
    }

    let out = "%PDF-1.4\n";
    const offsets: number[] = [];
    for (let id = 1; id < objects.length; id++) {
      offsets[id] = out.length;
      out += `${id} 0 obj\n${objects[id]}\nendobj\n`;
    }
    const xref = out.length;
    out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
    for (let id = 1; id < objects.length; id++) out += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
    out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    // Everything written is ASCII (see pdfSafe), so one byte per character.
    return Uint8Array.from(out, (c) => c.charCodeAt(0) & 0xff);
  }
}

// ---------------------------------------------------------------------------------------------
// Report tables
// ---------------------------------------------------------------------------------------------

export interface PdfTable {
  title: string;
  columns: Array<{ label: string; align: "left" | "right" }>;
  rows: string[][];
  totals?: string[];
}

/** One or more tables, A4 landscape, header row repeated on every page. */
export function buildTablesPdf(tables: PdfTable[], meta: { business: string; subtitle: string }): Uint8Array {
  const doc = new PdfDoc({ landscape: true });
  const M = 36;
  const SIZE = 8.5;
  const ROW = 16;
  const usable = doc.width - M * 2;
  const bottom = doc.height - 44;

  for (const t of tables) {
    // Column widths: content-based, then scaled to the page width.
    const natural = t.columns.map((c, i) => {
      const cells = [c.label, ...t.rows.slice(0, 200).map((r) => r[i] ?? ""), t.totals?.[i] ?? ""];
      return Math.min(190, Math.max(...cells.map((s) => textWidth(s, SIZE, true))) + 12);
    });
    const total = natural.reduce((a, b) => a + b, 0);
    const scale = total > usable ? usable / total : 1;
    const widths = natural.map((w) => w * scale);
    const xs: number[] = [];
    widths.reduce((acc, w, i) => ((xs[i] = acc), acc + w), M);

    let y = 0;
    const startPage = () => {
      doc.addPage();
      doc.text(M, 40, meta.business, { size: 13, bold: true });
      doc.text(doc.width - M, 40, meta.subtitle, { size: 9, align: "right", gray: 0.4 });
      doc.text(M, 62, t.title, { size: 11, bold: true });
      y = 78;
      doc.rect(M, y, usable, ROW, 0.93);
      t.columns.forEach((c, i) => {
        const x = c.align === "right" ? xs[i]! + widths[i]! - 5 : xs[i]! + 5;
        doc.text(x, y + 11, fitText(c.label, widths[i]! - 10, SIZE, true), { size: SIZE, bold: true, align: c.align });
      });
      y += ROW;
    };
    const drawRow = (cells: string[], bold = false) => {
      if (y + ROW > bottom) startPage();
      t.columns.forEach((c, i) => {
        const x = c.align === "right" ? xs[i]! + widths[i]! - 5 : xs[i]! + 5;
        doc.text(x, y + 11, fitText(cells[i] ?? "", widths[i]! - 10, SIZE, bold), { size: SIZE, bold, align: c.align });
      });
      doc.line(M, y + ROW, M + usable, y + ROW, { gray: bold ? 0.4 : 0.88 });
      y += ROW;
    };

    startPage();
    if (t.rows.length === 0) drawRow(["No data in this period."]);
    for (const r of t.rows) drawRow(r);
    if (t.totals) drawRow(t.totals, true);
  }
  doc.addPageNumbers(meta.business);
  return doc.build();
}

// ---------------------------------------------------------------------------------------------
// Invoice
// ---------------------------------------------------------------------------------------------

/** Brand colour of the invoice letterhead (deep teal). */
const BRAND: Rgb = [0.06, 0.3, 0.36];
const WHITE: Rgb = [1, 1, 1];

/**
 * The sale invoice, laid out like a printed invoice book: centred letterhead, "To" and date,
 * a ruled table padded to a fixed number of rows, totals with advance and balance, the amount in
 * words, bank details and three signature lines.
 */
export function buildInvoicePdf(v: InvoiceView): Uint8Array {
  const doc = new PdfDoc();
  const M = 40;
  const R = doc.width - M;
  const W = R - M;
  const mid = doc.width / 2;
  doc.addPage();

  // ---- Letterhead ----
  doc.rect(0, 0, doc.width, 6, BRAND);
  doc.logo(M, 18, 66);
  let y = 50;
  doc.text(mid, y, v.business.toUpperCase(), { size: 26, bold: true, align: "center", rgb: BRAND });
  y += 17;
  if (v.tagline) {
    doc.text(mid, y, v.tagline, { size: 10, align: "center", gray: 0.35 });
    y += 14;
  }
  for (const line of [v.address, v.phone && `Phone: ${v.phone}`, v.website].filter(Boolean) as string[]) {
    doc.text(mid, y, fitText(line, W, 9), { size: 9, align: "center", gray: 0.3 });
    y += 12;
  }
  y += 4;
  doc.line(M, y, R, y, { gray: 0.25, width: 1.2 });
  y += 14;
  const pill = textWidth("INVOICE", 11, true) + 30;
  doc.rect(mid - pill / 2, y - 2, pill, 18, BRAND);
  doc.text(mid, y + 11, "INVOICE", { size: 11, bold: true, align: "center", rgb: WHITE });
  y += 32;

  // ---- To / date ----
  const top = y;
  doc.text(M, y, "To:", { size: 10, bold: true });
  doc.text(M + 22, y, fitText(v.customer.name, 300, 11, true), { size: 11, bold: true });
  for (const line of [v.customer.address, v.customer.phone && `Phone: ${v.customer.phone}`].filter(Boolean) as string[]) {
    y += 13;
    doc.text(M + 22, y, fitText(line, 300, 9), { size: 9, gray: 0.3 });
  }
  doc.text(R - 170, top, "Date:", { size: 10, bold: true });
  doc.text(R, top, v.date, { size: 10, align: "right" });
  doc.text(R - 170, top + 14, "Invoice No:", { size: 10, bold: true });
  doc.text(R, top + 14, v.invoiceNo, { size: 10, align: "right" });
  y = Math.max(y, top + 14) + 18;

  // ---- Items table ----
  const cols = [
    { label: "SL NO", w: 42, align: "center" as const },
    { label: "Description Of Work", w: 205, align: "left" as const },
    { label: "Quantity", w: 98, align: "center" as const },
    { label: `Rate (${v.cur})`, w: 82, align: "right" as const },
    { label: `Amount (${v.cur})`, w: W - 42 - 205 - 98 - 82, align: "right" as const },
  ];
  const xs = cols.reduce<number[]>((a, c, i) => [...a, i === 0 ? M : a[i - 1]! + cols[i - 1]!.w], []);
  const cellX = (i: number) => (cols[i]!.align === "right" ? xs[i]! + cols[i]!.w - 6 : cols[i]!.align === "center" ? xs[i]! + cols[i]!.w / 2 : xs[i]! + 6);
  const ROW = 26;
  const vlines = (y0: number, y1: number) => {
    for (const x of [...xs.slice(1)]) doc.line(x, y0, x, y1, { gray: 0.55, width: 0.6 });
  };
  let tableTop = y;
  const head = () => {
    tableTop = y;
    doc.rect(M, y, W, 22, BRAND);
    cols.forEach((c, i) => doc.text(cellX(i), y + 14.5, c.label, { size: 9, bold: true, align: c.align, rgb: WHITE }));
    y += 22;
  };
  const closeTable = () => {
    doc.box(M, tableTop, W, y - tableTop, { gray: 0.4, width: 0.8 });
    vlines(tableTop + 22, y);
  };
  head();
  // Everything under the table: total-quantity row, totals beside "In words" + bank details,
  // signing space, signature lines with the signatory, and the footer. Blank rows fill the rest
  // of the first page, so the invoice ends neatly at the bottom with no empty bands.
  const totalsRows = 3 + (v.subtotal ? 1 : 0) + (v.discount ? 1 : 0) + (v.paymentDiscount ? 1 : 0);
  const leftW = xs[3]! - M - 16;
  const wordsLines = Math.min(wrap(v.inWords, leftW, 9).length, 3);
  const leftH = 27 + wordsLines * 12 + (v.note ? Math.min(wrap(`Note: ${v.note}`, leftW, 8.5).length, 2) * 11 : 0) + (v.bank.length ? 18 + 14 + Math.min(v.bank.length, 5) * 12 : 0);
  const blockH = Math.max(totalsRows * 20, leftH);
  const SIGN_SPACE = 40;
  const reserve = ROW + blockH + SIGN_SPACE + 60 + 26;
  // Blank rows (as in a printed invoice book) fill the first page down to the reserved footer.
  const rows = [...v.rows, ...Array.from({ length: Math.max(INVOICE_MIN_ROWS, 40) }, () => null)];
  const lastReal = v.rows.length - 1;
  for (const [idx, r] of rows.entries()) {
    // Product rows run to the bottom of a page; only the last one must leave room for the footer.
    const limit = r && idx < lastReal ? doc.height - 50 : doc.height - reserve;
    if (y + ROW > limit && r) {
      closeTable();
      doc.text(R, y + 14, "Continued on next page", { size: 8, align: "right", gray: 0.45 });
      doc.addPage();
      y = 50;
      head();
    } else if (!r && y + ROW > doc.height - reserve) {
      break; // padding rows only fill the first page
    }
    if (r) {
      doc.text(cellX(0), y + 16, String(r.sl), { size: 9.5, align: "center" });
      doc.text(cellX(1), y + 11, fitText(r.description, cols[1]!.w - 12, 9.5, true), { size: 9.5, bold: true });
      if (r.detail) doc.text(cellX(1), y + 21, fitText(r.detail, cols[1]!.w - 12, 7.5), { size: 7.5, gray: 0.4 });
      doc.text(cellX(2), r.qtySub ? y + 11 : y + 16, r.qty, { size: 9.5, bold: true, align: "center" });
      if (r.qtySub) doc.text(cellX(2), y + 21, r.qtySub, { size: 7.5, align: "center", gray: 0.4 });
      doc.text(cellX(3), y + 11, r.rate, { size: 9.5, align: "right" });
      doc.text(cellX(3), y + 21, r.rateUnit, { size: 7.5, align: "right", gray: 0.4 });
      doc.text(cellX(4), y + 16, r.amount, { size: 9.5, bold: true, align: "right" });
    }
    doc.line(M, y + ROW, R, y + ROW, { gray: 0.8, width: 0.4 });
    y += ROW;
  }
  // Total quantity row: pieces, and sq ft when any item has a sq ft size.
  doc.rect(M, y, W, ROW, [0.95, 0.96, 0.97]);
  doc.line(M, y, R, y, { gray: 0.4, width: 0.8 });
  doc.text(xs[2]! - 6, y + 16, "TOTAL QUANTITY", { size: 8.5, bold: true, align: "right", gray: 0.3 });
  doc.text(cellX(2), v.totalQty.sqft ? y + 11 : y + 16, v.totalQty.pcs, { size: 9.5, bold: true, align: "center" });
  if (v.totalQty.sqft) doc.text(cellX(2), y + 21.5, v.totalQty.sqft, { size: 8, bold: true, align: "center", rgb: BRAND });
  y += ROW;
  closeTable();

  // ---- Totals (under Rate / Amount) ----
  const labelX = xs[3]!;
  const totals: Array<[string, string, boolean]> = [
    ...(v.subtotal ? ([[`Subtotal ${v.cur}`, v.subtotal, false]] as Array<[string, string, boolean]>) : []),
    ...(v.discount ? ([[`Discount ${v.cur}`, `- ${v.discount}`, false]] as Array<[string, string, boolean]>) : []),
    [`Total ${v.cur}`, v.total, true],
    [`${v.paidLabel} ${v.cur}`, v.paid, false],
    ...(v.paymentDiscount ? ([[`Discount ${v.cur}`, `- ${v.paymentDiscount}`, false]] as Array<[string, string, boolean]>) : []),
    [`Balance ${v.cur}`, v.balance, true],
  ];
  const tTop = y;
  for (const [label, value, strong] of totals) {
    if (label.startsWith("Balance")) doc.rect(labelX, y, R - labelX, 20, [0.9, 0.95, 0.96]);
    doc.text(xs[4]! - 6, y + 13.5, label, { size: 9.5, bold: true, align: "right" });
    doc.text(R - 6, y + 13.5, value, { size: strong ? 10.5 : 9.5, bold: strong, align: "right" });
    doc.line(labelX, y + 20, R, y + 20, { gray: 0.55, width: 0.5 });
    y += 20;
  }
  doc.box(labelX, tTop, R - labelX, y - tTop, { gray: 0.4, width: 0.8 });
  doc.line(xs[4]!, tTop, xs[4]!, y, { gray: 0.55, width: 0.6 });

  // Amount in words, then the note and bank details, in the space beside the totals.
  doc.text(M, tTop + 14, "In words:", { size: 8.5, bold: true, gray: 0.3 });
  let ly = tTop + 27;
  wrap(v.inWords, labelX - M - 16, 9).slice(0, 3).forEach((l) => {
    doc.text(M, ly, l, { size: 9 });
    ly += 12;
  });
  if (v.note) {
    wrap(`Note: ${v.note}`, labelX - M - 16, 8.5).slice(0, 2).forEach((l) => {
      doc.text(M, ly + 2, l, { size: 8.5, gray: 0.4 });
      ly += 11;
    });
  }
  if (v.bank.length) {
    ly += 14;
    doc.text(M, ly, "Bank Details", { size: 9.5, bold: true, rgb: BRAND });
    v.bank.slice(0, 5).forEach((l, i) => doc.text(M, ly + 14 + i * 12, fitText(l, labelX - M - 16, 9), { size: 9, gray: 0.2 }));
    ly += 14 + Math.min(v.bank.length, 5) * 12;
  }

  if (v.cancelled) {
    doc.text(mid, tTop - 120, "CANCELLED", { size: 40, bold: true, align: "center", rgb: [0.8, 0.15, 0.15] });
  }

  // ---- Signatures: right after the totals block, with room to sign above the lines ----
  let by = Math.max(y, ly) + SIGN_SPACE;
  if (by + 60 > doc.height - 24) {
    doc.addPage();
    by = 50 + SIGN_SPACE;
  }
  const sigW = 140;
  const sigs: Array<[number, "left" | "center" | "right", string]> = [
    [M, "left", "Received by"],
    [mid - sigW / 2, "center", "Delivery"],
    [R - sigW, "right", `For ${v.business}`],
  ];
  for (const [x, , label] of sigs) {
    doc.line(x, by, x + sigW, by, { gray: 0.2, width: 0.7 });
    doc.text(x + sigW / 2, by + 13, fitText(label, sigW, 9.5, true), { size: 9.5, bold: true, align: "center" });
  }
  const sx = R - sigW / 2;
  [v.signatory.name, v.signatory.title, v.signatory.phone].filter(Boolean).forEach((l, i) =>
    doc.text(sx, by + 27 + i * 12, fitText(l!, sigW + 20, i === 0 ? 9 : 8.5, i === 0), { size: i === 0 ? 9 : 8.5, bold: i === 0, align: "center", gray: i === 0 ? 0 : 0.35 })
  );

  doc.rect(0, doc.height - 6, doc.width, 6, BRAND);
  doc.text(mid, doc.height - 16, "Thank you for your business.", { size: 8, align: "center", gray: 0.45 });
  if (doc.pages.length > 1) doc.addPageNumbers(v.invoiceNo);
  return doc.build();
}

/** Splits text into lines that fit a width (word wrap). */
function wrap(text: string, width: number, size: number): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const word of text.split(/\s+/)) {
    const next = cur ? `${cur} ${word}` : word;
    if (cur && textWidth(pdfSafe(next), size) > width) {
      lines.push(cur);
      cur = word;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}
