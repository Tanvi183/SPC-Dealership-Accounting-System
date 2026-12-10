import { PdfDoc, fitText, textWidth, type Rgb } from "./pdf";

/**
 * Branded list report (A4 portrait): teal letterhead band with the logo, up to four summary cards,
 * a table with coloured tags and amounts, a totals box, and a footer with page numbers.
 * Used by the section exports (Investment & Money, Expenses).
 */

export type Tone = "green" | "red" | "indigo" | "amber" | "slate" | "ink";

export interface BrandedColumn {
  label: string;
  /** Share of the table width. */
  weight: number;
  align?: "left" | "right";
  /** Muted grey text. */
  muted?: boolean;
  /** Bold text. */
  bold?: boolean;
}

export interface BrandedRow {
  cells: string[];
  /** Draw this column's text as a coloured pill. */
  tag?: { col: number; tone: Tone };
  /** Colour for right-aligned (amount) cells. */
  amountTone?: Tone;
}

export interface BrandedReport {
  business: string;
  title: string;
  /** Under the title, e.g. the period or filters. */
  subtitle?: string;
  generated: string;
  cards: Array<{ label: string; value: string }>;
  section: string;
  columns: BrandedColumn[];
  rows: BrandedRow[];
  empty: string;
  /** More tables after the first one, with the same columns (e.g. the dashboard summary). */
  more?: Array<{ section: string; rows: BrandedRow[]; empty: string }>;
  totals: Array<{ label: string; value: string; strong?: boolean }>;
}

const BRAND: Rgb = [0.06, 0.3, 0.36];
const BRAND_TINT: Rgb = [0.93, 0.96, 0.96];
const BRAND_SOFT: Rgb = [0.8, 0.9, 0.92];
const WHITE: Rgb = [1, 1, 1];
const INK: Rgb = [0.07, 0.09, 0.15];
const MUTED: Rgb = [0.42, 0.45, 0.5];
const ZEBRA: Rgb = [0.975, 0.98, 0.985];

const TONES: Record<Tone, { bg: Rgb; fg: Rgb }> = {
  green: { bg: [0.86, 0.97, 0.91], fg: [0.02, 0.47, 0.34] },
  red: { bg: [0.99, 0.9, 0.9], fg: [0.73, 0.11, 0.11] },
  indigo: { bg: [0.91, 0.92, 0.99], fg: [0.26, 0.22, 0.79] },
  amber: { bg: [1, 0.95, 0.82], fg: [0.71, 0.33, 0.04] },
  slate: { bg: [0.93, 0.94, 0.95], fg: [0.4, 0.43, 0.48] },
  ink: { bg: [0.93, 0.94, 0.95], fg: INK },
};

export function buildBrandedPdf(d: BrandedReport): Uint8Array {
  const doc = new PdfDoc();
  const M = 40;
  const W = doc.width - M * 2;
  const bottom = doc.height - 56;
  const ROW = 22;
  const SIZE = 8.5;

  const weights = d.columns.reduce((a, c) => a + c.weight, 0);
  const widths = d.columns.map((c) => (c.weight / weights) * W);
  const xs: number[] = [];
  widths.reduce((x, w, i) => ((xs[i] = x), x + w), M);

  let y = 0;
  const band = (first: boolean) => {
    doc.addPage();
    const h = first ? 78 : 46;
    doc.rect(0, 0, doc.width, h, BRAND);
    if (first) {
      doc.rect(M - 4, 17, 44, 44, WHITE);
      doc.logo(M - 2, 19, 40);
      doc.text(M + 52, 36, d.business, { size: 17, bold: true, rgb: WHITE });
      doc.text(M + 52, 54, d.title, { size: 10, rgb: BRAND_SOFT });
      doc.text(doc.width - M, 36, "REPORT", { size: 9, bold: true, align: "right", rgb: BRAND_SOFT });
      doc.text(doc.width - M, 54, `Generated ${d.generated}`, { size: 9, align: "right", rgb: WHITE });
    } else {
      doc.text(M, 28, `${d.business}  -  ${d.title}`, { size: 10, bold: true, rgb: WHITE });
      doc.text(doc.width - M, 28, `Generated ${d.generated}`, { size: 8.5, align: "right", rgb: BRAND_SOFT });
    }
    y = h + 22;
  };
  const head = () => {
    doc.rect(M, y, W, ROW, BRAND);
    d.columns.forEach((c, i) => {
      const right = c.align === "right";
      doc.text(right ? xs[i]! + widths[i]! - 8 : xs[i]! + 8, y + 14.5, fitText(c.label.toUpperCase(), widths[i]! - 12, 7.5, true), {
        size: 7.5,
        bold: true,
        align: right ? "right" : "left",
        rgb: WHITE,
      });
    });
    y += ROW;
  };

  band(true);
  if (d.subtitle) {
    doc.text(M, y - 4, d.subtitle, { size: 8.5, rgb: MUTED });
    y += 10;
  }
  // Summary cards, four to a row.
  const per = Math.min(4, d.cards.length);
  for (let start = 0; start < d.cards.length; start += 4) {
    const gap = 10;
    const cw = (W - gap * (per - 1)) / per;
    d.cards.slice(start, start + 4).forEach((card, i) => {
      const x = M + i * (cw + gap);
      doc.rect(x, y, cw, 54, BRAND_TINT);
      doc.rect(x, y, 3, 54, BRAND);
      doc.text(x + 12, y + 18, fitText(card.label.toUpperCase(), cw - 20, 7, true), { size: 7, bold: true, rgb: MUTED });
      doc.text(x + 12, y + 40, fitText(card.value, cw - 20, 13, true), { size: 13, bold: true, rgb: INK });
    });
    y += 54 + 10;
  }
  if (d.cards.length) y += 16;

  const drawRows = (list: BrandedRow[]) =>
    list.forEach((r, idx) => {
      if (y + ROW > bottom) {
        band(false);
        head();
      }
      if (idx % 2 === 1) doc.rect(M, y, W, ROW, ZEBRA);
      const base = y + 14.5;
      d.columns.forEach((c, i) => {
        const text = r.cells[i] ?? "";
        if (r.tag?.col === i && text) {
          const t = TONES[r.tag.tone];
          const label = fitText(text.toUpperCase(), widths[i]! - 20, 6.5, true);
          doc.rect(xs[i]! + 8, y + 6, textWidth(label, 6.5, true) + 10, 11, t.bg);
          doc.text(xs[i]! + 13, y + 14, label, { size: 6.5, bold: true, rgb: t.fg });
          return;
        }
        const right = c.align === "right";
        const rgb = right && r.amountTone ? (r.amountTone === "ink" ? INK : TONES[r.amountTone].fg) : c.muted || !text ? MUTED : INK;
        doc.text(right ? xs[i]! + widths[i]! - 8 : xs[i]! + 8, base, fitText(text || "-", widths[i]! - 14, SIZE, c.bold || right), {
          size: SIZE,
          bold: c.bold || right,
          align: right ? "right" : "left",
          rgb,
        });
      });
      doc.line(M, y + ROW, M + W, y + ROW, { gray: 0.9 });
      y += ROW;
    });

  const sections = [{ section: d.section, rows: d.rows, empty: d.empty }, ...(d.more ?? [])];
  sections.forEach((s, si) => {
    // Start a new page rather than split a short table (up to 6 lines) or leave a heading alone.
    if (si > 0) y += 30;
    const keep = s.rows.length <= 6 ? Math.max(1, s.rows.length) : 1;
    if (si > 0 && y + 10 + ROW * (1 + keep) > bottom) band(false);
    doc.text(M, y, s.section, { size: 12, bold: true, rgb: INK });
    if (!d.more) doc.text(doc.width - M, y, `${s.rows.length} ${s.rows.length === 1 ? "entry" : "entries"}`, { size: 8.5, align: "right", rgb: MUTED });
    y += 10;
    head();
    if (s.rows.length === 0) {
      doc.text(doc.width / 2, y + (d.more ? 15 : 22), s.empty, { size: 9, align: "center", rgb: MUTED });
      y += d.more ? 26 : 40;
    }
    drawRows(s.rows);
  });

  if (d.totals.length) {
    const bw = 250;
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
  }

  const total = doc.pages.length;
  for (let i = 0; i < total; i++) {
    doc.onPage(i, () => {
      doc.line(M, doc.height - 40, doc.width - M, doc.height - 40, { gray: 0.85 });
      doc.text(M, doc.height - 26, `${d.business}  -  ${d.title}`, { size: 7.5, rgb: MUTED });
      doc.text(doc.width - M, doc.height - 26, `Page ${i + 1} of ${total}`, { size: 7.5, align: "right", rgb: MUTED });
    });
  }
  return doc.build();
}
