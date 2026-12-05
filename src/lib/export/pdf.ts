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
    this.pages.forEach((p, i) => {
      const pid = 5 + i * 2;
      const stream = p.ops.join("\n");
      objects[pid] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.width} ${this.height}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pid + 1} 0 R >>`;
      objects[pid + 1] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
    });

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

export interface InvoiceData {
  business: string;
  address?: string | null;
  phone?: string | null;
  invoiceNo: string;
  date: string;
  status?: string;
  customer: { name: string; phone?: string | null; address?: string | null };
  items: Array<{ product: string; batch: string; qty: string; rate: string; discount: string; total: string }>;
  subtotal: string;
  discount: string;
  total: string;
  paid: string;
  due: string;
  note?: string | null;
}

export function buildInvoicePdf(d: InvoiceData): Uint8Array {
  const doc = new PdfDoc();
  const M = 40;
  const R = doc.width - M;
  doc.addPage();

  doc.text(M, 56, d.business, { size: 18, bold: true });
  let y = 72;
  for (const line of [d.address, d.phone]) {
    if (line) {
      doc.text(M, y, line, { size: 9, gray: 0.35 });
      y += 12;
    }
  }
  doc.text(R, 56, "INVOICE", { size: 18, bold: true, align: "right" });
  doc.text(R, 72, d.invoiceNo, { size: 11, bold: true, align: "right" });
  doc.text(R, 86, d.date, { size: 9, align: "right", gray: 0.35 });
  if (d.status) doc.text(R, 100, d.status, { size: 9, bold: true, align: "right", gray: 0.35 });

  y = Math.max(y, 108) + 14;
  doc.line(M, y, R, y, { gray: 0.6 });
  y += 18;
  doc.text(M, y, "Bill to", { size: 8, gray: 0.45 });
  y += 14;
  doc.text(M, y, d.customer.name, { size: 11, bold: true });
  for (const line of [d.customer.phone, d.customer.address]) {
    if (line) {
      y += 13;
      doc.text(M, y, line, { size: 9, gray: 0.35 });
    }
  }
  y += 26;

  const cols = [
    { label: "Product", x: M, w: 205, align: "left" as const },
    { label: "Batch", x: M + 205, w: 70, align: "left" as const },
    { label: "Qty", x: M + 275, w: 60, align: "right" as const },
    { label: "Rate", x: M + 335, w: 70, align: "right" as const },
    { label: "Discount", x: M + 405, w: 55, align: "right" as const },
    { label: "Total", x: M + 460, w: R - (M + 460), align: "right" as const },
  ];
  const head = () => {
    doc.rect(M, y, R - M, 18, 0.93);
    for (const c of cols) doc.text(c.align === "right" ? c.x + c.w - 4 : c.x + 4, y + 12, c.label, { size: 8.5, bold: true, align: c.align });
    y += 18;
  };
  head();
  for (const it of d.items) {
    if (y > doc.height - 150) {
      doc.addPage();
      y = 50;
      head();
    }
    const cells = [it.product, it.batch, it.qty, it.rate, it.discount, it.total];
    cols.forEach((c, i) => doc.text(c.align === "right" ? c.x + c.w - 4 : c.x + 4, y + 12, fitText(cells[i]!, c.w - 8, 9), { size: 9, align: c.align }));
    doc.line(M, y + 18, R, y + 18, { gray: 0.88 });
    y += 18;
  }

  y += 16;
  if (y > doc.height - 120) {
    doc.addPage();
    y = 60;
  }
  const row = (label: string, value: string, bold = false) => {
    doc.text(R - 120, y, label, { size: bold ? 11 : 9.5, bold, align: "right" });
    doc.text(R, y, value, { size: bold ? 11 : 9.5, bold, align: "right" });
    y += bold ? 18 : 15;
  };
  row("Subtotal", d.subtotal);
  if (d.discount && d.discount !== "0" && !/^\D*0(\.0+)?$/.test(d.discount)) row("Discount", `- ${d.discount}`);
  row("Total", d.total, true);
  row("Paid", d.paid);
  row("Due", d.due, true);
  if (d.note) {
    y += 8;
    doc.text(M, y, `Note: ${d.note}`, { size: 9, gray: 0.35 });
  }
  doc.text(doc.width / 2, doc.height - 40, "Thank you for your business.", { size: 9, align: "center", gray: 0.45 });
  return doc.build();
}
