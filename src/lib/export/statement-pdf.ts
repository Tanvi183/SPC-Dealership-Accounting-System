import { PdfDoc, fitText, type Rgb } from "./pdf";

/** Account statement with the company, A4 portrait, letterhead style. Amounts arrive formatted. */
export interface StatementData {
  business: { name: string; address?: string | null; phone?: string | null };
  asOf: string;
  period: string;
  generatedBy: string;
  company: { name: string; dealerCode?: string | null; contactPerson?: string | null; phone?: string | null; email?: string | null; address?: string | null };
  summary: Array<{ label: string; value: string; strong?: boolean }>;
  rows: Array<{ date: string; detail: string; purchase: string; paid: string; balance: string; opening?: boolean }>;
  totals: { purchase: string; paid: string };
  closing: { label: string; value: string; advance: boolean };
}

const INDIGO: Rgb = [0.22, 0.2, 0.6];
const DARK: Rgb = [0.09, 0.11, 0.17];
const STRIPE: Rgb = [0.965, 0.97, 0.98];
const AMBER_BG: Rgb = [1, 0.97, 0.9];
const AMBER: Rgb = [0.6, 0.33, 0.04];
const GREEN_BG: Rgb = [0.92, 0.98, 0.94];
const GREEN: Rgb = [0.02, 0.45, 0.3];

export function buildStatementPdf(d: StatementData): Uint8Array {
  const doc = new PdfDoc();
  const M = 36;
  const R = doc.width - M;
  const W = R - M;
  const bottom = doc.height - 60;

  // ---- Letterhead -------------------------------------------------------------------------
  doc.addPage();
  doc.rect(0, 0, doc.width, 6, INDIGO);
  doc.text(M, 46, d.business.name, { size: 18, bold: true, rgb: DARK });
  let ly = 62;
  for (const line of [d.business.address, d.business.phone ? `Phone: ${d.business.phone}` : null]) {
    if (line) {
      doc.text(M, ly, fitText(line, 270, 9), { size: 9, gray: 0.4 });
      ly += 12;
    }
  }
  doc.text(R, 44, "ACCOUNT STATEMENT", { size: 15, bold: true, align: "right", rgb: INDIGO });
  doc.text(R, 60, `As of ${d.asOf}`, { size: 9, align: "right", gray: 0.35 });
  doc.text(R, 72, `Period: ${d.period}`, { size: 9, align: "right", gray: 0.35 });

  let y = Math.max(ly, 84) + 10;
  doc.line(M, y, R, y, { gray: 0.82 });
  y += 16;

  // ---- Company + summary boxes ------------------------------------------------------------
  const boxW = (W - 14) / 2;
  const companyLines = [
    d.company.dealerCode ? `Dealer code: ${d.company.dealerCode}` : null,
    d.company.contactPerson ? `Contact: ${d.company.contactPerson}` : null,
    d.company.phone ? `Phone: ${d.company.phone}` : null,
    d.company.email ? `Email: ${d.company.email}` : null,
    d.company.address ?? null,
  ].filter((l): l is string => Boolean(l));
  const boxH = Math.max(28 + 16 + companyLines.length * 12, 24 + d.summary.length * 15) + 10;

  doc.rect(M, y, boxW, boxH, STRIPE);
  doc.text(M + 12, y + 17, "STATEMENT FOR", { size: 7.5, bold: true, gray: 0.45 });
  doc.text(M + 12, y + 34, fitText(d.company.name, boxW - 24, 12, true), { size: 12, bold: true, rgb: DARK });
  companyLines.forEach((l, i) => doc.text(M + 12, y + 50 + i * 12, fitText(l, boxW - 24, 8.5), { size: 8.5, gray: 0.3 }));

  const sx = M + boxW + 14;
  doc.box(sx, y, boxW, boxH);
  doc.text(sx + 12, y + 17, "ACCOUNT SUMMARY", { size: 7.5, bold: true, gray: 0.45 });
  d.summary.forEach((s, i) => {
    const ry = y + 34 + i * 15;
    doc.text(sx + 12, ry, s.label, { size: 9, gray: 0.35 });
    doc.text(sx + boxW - 12, ry, s.value, { size: 9, bold: s.strong, align: "right", rgb: s.strong ? DARK : undefined });
  });
  y += boxH + 22;

  // ---- Transactions table -----------------------------------------------------------------
  const cols = [
    { label: "Date", w: 70, align: "left" as const },
    { label: "Particulars", w: W - 70 - 3 * 84, align: "left" as const },
    { label: "Purchase", w: 84, align: "right" as const },
    { label: "Paid", w: 84, align: "right" as const },
    { label: "Balance", w: 84, align: "right" as const },
  ];
  const xs: number[] = [];
  cols.reduce((acc, c, i) => ((xs[i] = acc), acc + c.w), M);
  const cellX = (i: number) => (cols[i]!.align === "right" ? xs[i]! + cols[i]!.w - 7 : xs[i]! + 7);
  const ROW = 20;

  const head = () => {
    doc.rect(M, y, W, 22, DARK);
    cols.forEach((c, i) => doc.text(cellX(i), y + 14.5, c.label.toUpperCase(), { size: 7.5, bold: true, align: c.align, gray: 1 }));
    y += 22;
  };
  const newPage = () => {
    doc.addPage();
    doc.rect(0, 0, doc.width, 6, INDIGO);
    doc.text(M, 34, `${d.business.name} - Statement for ${d.company.name}`, { size: 9, bold: true, gray: 0.3 });
    doc.text(R, 34, `As of ${d.asOf}`, { size: 9, align: "right", gray: 0.45 });
    y = 50;
    head();
  };

  doc.text(M, y, "Transactions", { size: 11, bold: true, rgb: DARK });
  y += 10;
  head();
  d.rows.forEach((r, n) => {
    if (y + ROW > bottom - 80) newPage();
    if (r.opening) doc.rect(M, y, W, ROW, [0.94, 0.95, 0.99]);
    else if (n % 2 === 0) doc.rect(M, y, W, ROW, STRIPE);
    const cells = [r.date, r.detail, r.purchase, r.paid, r.balance];
    cells.forEach((v, i) =>
      doc.text(cellX(i), y + 13, fitText(v, cols[i]!.w - 14, 8.5, i === 4 || (r.opening && i > 0)), { size: 8.5, bold: i === 4 || (r.opening && i > 0), align: cols[i]!.align, gray: i === 0 ? 0.35 : 0.1 })
    );
    y += ROW;
  });
  doc.line(M, y, R, y, { gray: 0.25, width: 0.8 });
  doc.text(cellX(1), y + 14, "Totals", { size: 8.5, bold: true });
  doc.text(cellX(2), y + 14, d.totals.purchase, { size: 8.5, bold: true, align: "right" });
  doc.text(cellX(3), y + 14, d.totals.paid, { size: 8.5, bold: true, align: "right" });
  y += 22;
  doc.line(M, y, R, y, { gray: 0.25, width: 0.8 });
  y += 16;

  // ---- Closing balance --------------------------------------------------------------------
  if (y + 48 > bottom) newPage();
  const cw = 230;
  doc.rect(R - cw, y, cw, 40, d.closing.advance ? GREEN_BG : AMBER_BG);
  doc.rect(R - cw, y, 3, 40, d.closing.advance ? GREEN : AMBER);
  doc.text(R - cw + 14, y + 16, d.closing.label.toUpperCase(), { size: 7.5, bold: true, rgb: d.closing.advance ? GREEN : AMBER });
  doc.text(R - 12, y + 30, d.closing.value, { size: 14, bold: true, align: "right", rgb: d.closing.advance ? GREEN : AMBER });

  // ---- Footer on every page ---------------------------------------------------------------
  const total = doc.pages.length;
  for (let i = 0; i < total; i++) {
    doc.onPage(i, () => {
      doc.line(M, doc.height - 42, R, doc.height - 42, { gray: 0.85 });
      doc.text(M, doc.height - 28, `Computer-generated statement. Generated by ${d.generatedBy} on ${d.asOf}.`, { size: 7.5, gray: 0.5 });
      doc.text(R, doc.height - 28, `Page ${i + 1} of ${total}`, { size: 7.5, align: "right", gray: 0.5 });
    });
  }
  return doc.build();
}
