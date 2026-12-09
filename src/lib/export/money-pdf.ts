import { PdfDoc, fitText, textWidth, type Rgb } from "./pdf";

/**
 * Investment & Money history as a branded PDF (A4 portrait): a teal letterhead band, four
 * summary cards, then the history table with coloured type tags and amounts, and a totals block.
 */

export interface MoneyPdfRow {
  date: string;
  kind: "INVESTMENT" | "WITHDRAWAL" | "TRANSFER";
  what: string;
  amount: string;
  note: string;
  by: string;
}

export interface MoneyPdfData {
  business: string;
  generated: string;
  cards: Array<{ label: string; value: string }>;
  rows: MoneyPdfRow[];
  totals: Array<{ label: string; value: string; strong?: boolean }>;
}

const BRAND: Rgb = [0.06, 0.3, 0.36];
const BRAND_TINT: Rgb = [0.93, 0.96, 0.96];
const WHITE: Rgb = [1, 1, 1];
const INK: Rgb = [0.07, 0.09, 0.15];
const MUTED: Rgb = [0.42, 0.45, 0.5];
const ZEBRA: Rgb = [0.975, 0.98, 0.985];

const TAG: Record<MoneyPdfRow["kind"], { label: string; bg: Rgb; fg: Rgb; amount: Rgb }> = {
  INVESTMENT: { label: "ADDED", bg: [0.86, 0.97, 0.91], fg: [0.02, 0.47, 0.34], amount: [0.02, 0.47, 0.34] },
  WITHDRAWAL: { label: "DEDUCTED", bg: [0.99, 0.9, 0.9], fg: [0.73, 0.11, 0.11], amount: [0.73, 0.11, 0.11] },
  TRANSFER: { label: "MOVED", bg: [0.91, 0.92, 0.99], fg: [0.26, 0.22, 0.79], amount: INK },
};

export function buildMoneyPdf(d: MoneyPdfData): Uint8Array {
  const doc = new PdfDoc();
  const M = 40;
  const W = doc.width - M * 2;
  const bottom = doc.height - 56;
  const ROW = 22;
  const SIZE = 8.5;

  // Columns: Date | Type | Details | Note | By | Amount
  const cols = [
    { label: "DATE", w: 64, align: "left" as const },
    { label: "TYPE", w: 62, align: "left" as const },
    { label: "DETAILS", w: 118, align: "left" as const },
    { label: "NOTE", w: 112, align: "left" as const },
    { label: "BY", w: 75, align: "left" as const },
    { label: "AMOUNT", w: W - (64 + 62 + 118 + 112 + 75), align: "right" as const },
  ];
  const xs: number[] = [];
  cols.reduce((x, c, i) => ((xs[i] = x), x + c.w), M);

  let y = 0;

  const band = (first: boolean) => {
    doc.addPage();
    const h = first ? 78 : 46;
    doc.rect(0, 0, doc.width, h, BRAND);
    if (first) {
      doc.rect(M - 4, 17, 44, 44, WHITE);
      doc.logo(M - 2, 19, 40);
      doc.text(M + 52, 36, d.business, { size: 17, bold: true, rgb: WHITE });
      doc.text(M + 52, 54, "Investment & Money  -  History", { size: 10, rgb: [0.8, 0.9, 0.92] });
      doc.text(doc.width - M, 36, "STATEMENT", { size: 9, bold: true, align: "right", rgb: [0.8, 0.9, 0.92] });
      doc.text(doc.width - M, 54, `Generated ${d.generated}`, { size: 9, align: "right", rgb: WHITE });
    } else {
      doc.text(M, 28, `${d.business}  -  Investment & Money History`, { size: 10, bold: true, rgb: WHITE });
      doc.text(doc.width - M, 28, `Generated ${d.generated}`, { size: 8.5, align: "right", rgb: [0.8, 0.9, 0.92] });
    }
    y = h + 22;
  };

  const tableHead = () => {
    doc.rect(M, y, W, ROW, BRAND);
    cols.forEach((c, i) => {
      const x = c.align === "right" ? xs[i]! + c.w - 8 : xs[i]! + 8;
      doc.text(x, y + 14.5, c.label, { size: 7.5, bold: true, align: c.align, rgb: WHITE });
    });
    y += ROW;
  };

  // ---- First page: letterhead + summary cards.
  band(true);
  const gap = 10;
  const cw = (W - gap * (d.cards.length - 1)) / d.cards.length;
  d.cards.forEach((card, i) => {
    const x = M + i * (cw + gap);
    doc.rect(x, y, cw, 54, BRAND_TINT);
    doc.rect(x, y, 3, 54, BRAND);
    doc.text(x + 12, y + 18, card.label.toUpperCase(), { size: 7, bold: true, rgb: MUTED });
    doc.text(x + 12, y + 40, fitText(card.value, cw - 20, 13, true), { size: 13, bold: true, rgb: INK });
  });
  y += 54 + 26;

  doc.text(M, y, "History", { size: 12, bold: true, rgb: INK });
  doc.text(doc.width - M, y, `${d.rows.length} ${d.rows.length === 1 ? "entry" : "entries"}`, { size: 8.5, align: "right", rgb: MUTED });
  y += 10;
  tableHead();

  if (d.rows.length === 0) {
    doc.text(doc.width / 2, y + 22, "No investments or transfers yet.", { size: 9, align: "center", rgb: MUTED });
    y += 40;
  }

  d.rows.forEach((r, idx) => {
    if (y + ROW > bottom) {
      band(false);
      tableHead();
    }
    if (idx % 2 === 1) doc.rect(M, y, W, ROW, ZEBRA);
    const tag = TAG[r.kind];
    const base = y + 14.5;
    doc.text(xs[0]! + 8, base, r.date, { size: SIZE, rgb: INK });
    // Tag pill.
    const tw = textWidth(tag.label, 6.5, true) + 10;
    doc.rect(xs[1]! + 8, y + 6, tw, 11, tag.bg);
    doc.text(xs[1]! + 13, y + 14, tag.label, { size: 6.5, bold: true, rgb: tag.fg });
    doc.text(xs[2]! + 8, base, fitText(r.what, cols[2]!.w - 14, SIZE), { size: SIZE, rgb: INK });
    doc.text(xs[3]! + 8, base, fitText(r.note || "-", cols[3]!.w - 14, SIZE), { size: SIZE, rgb: r.note ? INK : MUTED });
    doc.text(xs[4]! + 8, base, fitText(r.by, cols[4]!.w - 14, SIZE), { size: SIZE, rgb: MUTED });
    doc.text(xs[5]! + cols[5]!.w - 8, base, r.amount, { size: SIZE, bold: true, align: "right", rgb: tag.amount });
    doc.line(M, y + ROW, M + W, y + ROW, { gray: 0.9 });
    y += ROW;
  });

  // ---- Totals block, right-aligned.
  const bw = 240;
  const bh = 18 * d.totals.length + 16;
  if (y + 20 + bh > bottom) band(false);
  y += 20;
  const bx = M + W - bw;
  doc.rect(bx, y, bw, bh, BRAND_TINT);
  doc.rect(bx, y, bw, 3, BRAND);
  let ty = y + 22;
  for (const t of d.totals) {
    doc.text(bx + 12, ty, t.label, { size: t.strong ? 9.5 : 8.5, bold: t.strong, rgb: t.strong ? INK : MUTED });
    doc.text(bx + bw - 12, ty, t.value, { size: t.strong ? 10.5 : 9, bold: true, align: "right", rgb: INK });
    ty += 18;
  }

  // ---- Footer on every page.
  const total = doc.pages.length;
  for (let i = 0; i < total; i++) {
    doc.onPage(i, () => {
      doc.line(M, doc.height - 40, doc.width - M, doc.height - 40, { gray: 0.85 });
      doc.text(M, doc.height - 26, `${d.business}  -  Investment & Money`, { size: 7.5, rgb: MUTED });
      doc.text(doc.width - M, doc.height - 26, `Page ${i + 1} of ${total}`, { size: 7.5, align: "right", rgb: MUTED });
    });
  }
  return doc.build();
}
