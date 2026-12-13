/**
 * Minimal dependency-free XLSX writer: one or more sheets of strings/numbers, a bold header row,
 * packed in an uncompressed ("stored") ZIP. Enough for report exports that open in Excel,
 * LibreOffice and Google Sheets.
 */

/** A value, or a value with a style id from XS (styled sheets). */
export type Cell = string | number | null | undefined | { v: string | number | null; s: number };

export interface Sheet {
  name: string;
  rows: Cell[][];
  /** Styled sheets: no automatic bold first row; use XS style ids on cells instead. */
  styled?: boolean;
  /** Column widths in characters. */
  cols?: number[];
  /** Merged ranges, e.g. "A1:E1". */
  merges?: string[];
  /** Rows above this (1-based row number of the first scrolling row) stay frozen. Default 2. */
  freezeAt?: number;
  /** Row heights in points, by 0-based row index (undefined = Excel default). */
  heights?: Array<number | undefined>;
  /** Print landscape, fitted to one page wide. */
  landscape?: boolean;
}

/** Style ids for styled sheets (see styles.xml below). */
export const XS = {
  plain: 0,
  bold: 1,
  title: 2,
  muted: 3,
  head: 4,
  headRight: 5,
  text: 6,
  money: 7,
  balance: 8,
  openText: 9,
  openBalance: 10,
  totalLabel: 11,
  totalMoney: 12,
  totalBalance: 13,
  label: 14,
  value: 15,
  valueText: 16,
  owedMoney: 17,
  advanceMoney: 18,
  owedLabel: 19,
  advanceLabel: 20,
  heading: 21,
  textMuted: 22,
  // Branded (teal) styles for the Investment & Money export.
  band: 23,
  bandMuted: 24,
  brandHead: 25,
  brandHeadRight: 26,
  cardLabel: 27,
  cardValue: 28,
  tagAdded: 29,
  tagDeducted: 30,
  tagMoved: 31,
  moneyGreen: 32,
  moneyRed: 33,
  moneyInk: 34,
  brandTotalLabel: 35,
  brandTotalMoney: 36,
  tagAmber: 37,
  tagSlate: 38,
  moneyMuted: 39,
  // Branded report layout (cards, section heading, striped rows, totals box).
  bandRight: 40,
  sectionTitle: 41,
  sectionMeta: 42,
  cardBoxLabel: 43,
  cardBoxMoney: 44,
  cardBoxText: 45,
  totLabel: 46,
  totValue: 47,
  totLabelStrong: 48,
  totValueStrong: 49,
  /** Table body styles; add 1 for the striped (zebra) row version. */
  rowText: 50,
  rowMuted: 52,
  rowBold: 54,
  rowMoneyInk: 56,
  rowMoneyGreen: 58,
  rowMoneyRed: 60,
  rowMoneyMuted: 62,
  /** Report tables (add 1 for striped): whole numbers, 2-decimal numbers, money in regular weight. */
  rowInt: 64,
  rowDec: 66,
  rowAmount: 68,
  /** Report total row: label, money, whole number, decimal number. */
  totRowText: 70,
  totRowAmount: 71,
  totRowInt: 72,
  totRowDec: 73,
  /** Report dates (real Excel dates shown as 05 Dec 2026); add 1 for striped. */
  rowDate: 74,
} as const;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Builds a ZIP archive with every entry stored (no compression). */
export function zipStore(files: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 names
    lv.setUint16(8, 0, true); // stored
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x21, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, f.data.length, true);
    lv.setUint32(22, f.data.length, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    local.set(name, 30);
    chunks.push(local, f.data);

    const cen = new Uint8Array(46 + name.length);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x21, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, f.data.length, true);
    cv.setUint32(24, f.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    cen.set(name, 46);
    central.push(cen);
    offset += local.length + f.data.length;
  }
  const centralSize = central.reduce((a, c) => a + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const all = [...chunks, ...central, end];
  const out = new Uint8Array(all.reduce((a, c) => a + c.length, 0));
  let p = 0;
  for (const c of all) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

function esc(s: string): string {
  // Strip characters XML 1.0 forbids, then escape markup.
  return s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function colName(i: number): string {
  let s = "";
  let n = i + 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Excel sheet names: max 31 chars, no []:*?/\ and unique. */
function sheetName(name: string, used: Set<string>): string {
  const base = name.replace(/[[\]:*?/\\]/g, " ").slice(0, 31).trim() || "Sheet";
  let n = base;
  for (let i = 2; used.has(n.toLowerCase()); i++) n = `${base.slice(0, 28)} ${i}`;
  used.add(n.toLowerCase());
  return n;
}

function sheetXml(sheet: Sheet): string {
  const { rows } = sheet;
  const body = rows
    .map((row, r) => {
      const cells = row
        .map((cell, c) => {
          const ref = `${colName(c)}${r + 1}`;
          const styled = cell !== null && typeof cell === "object";
          const v = styled ? cell.v : cell;
          const sid = styled ? cell.s : !sheet.styled && r === 0 ? 1 : 0;
          const style = sid ? ` s="${sid}"` : "";
          if (v === null || v === undefined || v === "") return styled ? `<c r="${ref}"${style}/>` : "";
          if (typeof v === "number" && Number.isFinite(v)) return `<c r="${ref}"${style}><v>${v}</v></c>`;
          // Guard against formula injection when the file is opened in a spreadsheet.
          const s = String(v);
          const text = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
          return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${esc(text)}</t></is></c>`;
        })
        .join("");
      const ht = sheet.heights?.[r];
      return `<row r="${r + 1}"${ht ? ` ht="${ht}" customHeight="1"` : ""}>${cells}</row>`;
    })
    .join("");
  const freeze = sheet.freezeAt ?? 2;
  const pane = freeze > 1 ? `<pane ySplit="${freeze - 1}" topLeftCell="A${freeze}" activePane="bottomLeft" state="frozen"/>` : "";
  const grid = sheet.styled ? ' showGridLines="0"' : "";
  const cols = sheet.cols?.length ? `<cols>${sheet.cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : "";
  const merges = sheet.merges?.length ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` : "";
  const pr = sheet.landscape ? '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' : "";
  const print = sheet.landscape
    ? '<printOptions horizontalCentered="1"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>'
    : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${pr}<sheetViews><sheetView workbookViewId="0"${grid}>${pane}</sheetView></sheetViews>${cols}<sheetData>${body}</sheetData>${merges}${print}</worksheet>`;
}

const fill = (rgb: string) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${rgb}"/><bgColor indexed="64"/></patternFill></fill>`;
const font = (o: { b?: boolean; sz?: number; color?: string } = {}) => `<font>${o.b ? "<b/>" : ""}<sz val="${o.sz ?? 11}"/>${o.color ? `<color rgb="FF${o.color}"/>` : ""}<name val="Calibri"/></font>`;
const xf = (
  numFmt: number,
  fontId: number,
  fillId: number,
  borderId: number,
  align?: "left" | "right" | "center",
  o: { v?: "top" | "center" | "bottom"; wrap?: boolean; indent?: number } = {}
) =>
  `<xf numFmtId="${numFmt}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"${
    align
      ? ` applyAlignment="1"><alignment horizontal="${align}" vertical="${o.v ?? "center"}"${o.wrap ? ' wrapText="1"' : ""}${o.indent ? ` indent="${o.indent}"` : ""}/></xf>`
      : "/>"
  }`;

// fonts: 0 normal, 1 bold, 2 title, 3 muted, 4 bold white, 5 bold 12, 6 bold green, 7 bold amber
const FONTS = [font(), font({ b: true }), font({ b: true, sz: 16, color: "1E1B4B" }), font({ sz: 10, color: "6B7280" }), font({ b: true, color: "FFFFFF" }), font({ b: true, sz: 12, color: "111827" }), font({ b: true, sz: 12, color: "047857" }), font({ b: true, sz: 12, color: "B45309" }),
  // 8 white title, 9 bold green, 10 bold red, 11 bold indigo, 12 small muted bold, 13 bold 14, 14 light teal
  font({ b: true, sz: 16, color: "FFFFFF" }), font({ b: true, color: "047857" }), font({ b: true, color: "B91C1C" }), font({ b: true, color: "4338CA" }), font({ b: true, sz: 9, color: "6B7280" }), font({ b: true, sz: 14, color: "111827" }), font({ sz: 10, color: "CCE3E7" }),
  // 15 bold amber, 16 bold slate
  font({ b: true, color: "B45309" }), font({ b: true, color: "64748B" })];
// fills: 0 none, 1 gray125, 2 dark, 3 light gray, 4 indigo tint, 5 green tint, 6 amber tint
const FILLS = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>', fill("1F2937"), fill("F3F4F6"), fill("EEF2FF"), fill("ECFDF5"), fill("FFFBEB"),
  // 7 brand teal, 8 teal tint, 9 green tag, 10 red tag, 11 indigo tag
  fill("0F4C5C"), fill("EAF4F5"), fill("DCFCE7"), fill("FEE2E2"), fill("E0E7FF"),
  // 12 amber tag, 13 slate tag
  fill("FEF3C7"), fill("F1F5F9"),
  // 14 zebra stripe
  fill("F7FAFB")];
// borders: 0 none, 1 thin bottom, 2 thin top + double bottom
const BORDERS = [
  "<border><left/><right/><top/><bottom/><diagonal/></border>",
  '<border><left/><right/><top/><bottom style="thin"><color rgb="FFE5E7EB"/></bottom><diagonal/></border>',
  '<border><left/><right/><top style="thin"><color rgb="FF374151"/></top><bottom style="double"><color rgb="FF374151"/></bottom><diagonal/></border>',
  // 3 summary card: teal accent bar on the left, white gap on the right
  '<border><left style="thick"><color rgb="FF0F4C5C"/></left><right style="thick"><color rgb="FFFFFFFF"/></right><top/><bottom/><diagonal/></border>',
  // 4 totals box top rule
  '<border><left/><right/><top style="medium"><color rgb="FF0F4C5C"/></top><bottom style="thin"><color rgb="FFD5E3E6"/></bottom><diagonal/></border>',
  // 5 totals box row divider
  '<border><left/><right/><top/><bottom style="thin"><color rgb="FFD5E3E6"/></bottom><diagonal/></border>',
];
// 164 money, 165 balance (negative shown as an advance)
// 166 whole number, 167 money with negatives in red
const NUMFMTS = '<numFmts count="5"><numFmt numFmtId="168" formatCode="dd mmm yyyy"/><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="#,##0.00;#,##0.00&quot; advance&quot;;0.00"/><numFmt numFmtId="166" formatCode="#,##0;[Red]-#,##0"/><numFmt numFmtId="167" formatCode="#,##0.00;[Red]-#,##0.00"/></numFmts>';
// Order matches XS.
const XFS = [
  xf(0, 0, 0, 0), xf(0, 1, 0, 0), xf(0, 2, 0, 0), xf(0, 3, 0, 0),
  xf(0, 4, 2, 0, "left"), xf(0, 4, 2, 0, "right"),
  xf(0, 0, 0, 1), xf(164, 0, 0, 1), xf(165, 1, 0, 1),
  xf(0, 1, 4, 1), xf(165, 1, 4, 1),
  xf(0, 1, 3, 2), xf(164, 1, 3, 2), xf(165, 1, 3, 2),
  xf(0, 3, 0, 0), xf(164, 1, 0, 0, "right"), xf(0, 1, 0, 0, "right"),
  xf(164, 7, 6, 0, "right"), xf(164, 6, 5, 0, "right"), xf(0, 7, 6, 0), xf(0, 6, 5, 0),
  xf(0, 5, 0, 0), xf(0, 3, 0, 1),
  xf(0, 8, 7, 0, "left", { indent: 1 }), xf(0, 14, 7, 0, "left", { indent: 1 }), xf(0, 4, 7, 0, "left", { indent: 1 }), xf(0, 4, 7, 0, "right", { indent: 1 }),
  xf(0, 12, 8, 0, "left"), xf(164, 13, 8, 0, "left"),
  xf(0, 9, 9, 1, "center"), xf(0, 10, 10, 1, "center"), xf(0, 11, 11, 1, "center"),
  xf(164, 9, 0, 1), xf(164, 10, 0, 1), xf(164, 1, 0, 1),
  xf(0, 1, 8, 2), xf(164, 1, 8, 2),
  xf(0, 15, 12, 1, "center"), xf(0, 16, 13, 1, "center"), xf(164, 16, 0, 1),
  // 40 band right, 41 section title, 42 section meta
  xf(0, 14, 7, 0, "right", { indent: 1 }), xf(0, 5, 0, 0, "left", { v: "bottom" }), xf(0, 3, 0, 0, "right", { v: "bottom" }),
  // 43-45 summary cards
  xf(0, 12, 8, 3, "left", { v: "bottom", indent: 1 }), xf(164, 13, 8, 3, "left", { v: "top", indent: 1 }), xf(0, 13, 8, 3, "left", { v: "top", indent: 1 }),
  // 46-49 totals box
  xf(0, 3, 8, 5, "left", { indent: 1 }), xf(164, 1, 8, 5, "right", { indent: 1 }), xf(0, 5, 8, 4, "left", { indent: 1 }), xf(164, 5, 8, 4, "right", { indent: 1 }),
  // 50-63 table body: [plain, striped] for text, muted, bold, money ink/green/red/muted
  ...([[0, 0], [0, 3], [0, 1], [164, 1], [164, 9], [164, 10], [164, 16]] as const).flatMap(([fmt, fnt]) =>
    [0, 14].map((fl) => xf(fmt, fnt, fl, 1, fmt ? "right" : "left", fmt ? { indent: 1 } : { wrap: true, indent: 1 }))
  ),
  // 64-69 report body numbers: [plain, striped] for whole, decimal, money
  ...[166, 167, 167].flatMap((fmt) => [0, 14].map((fl) => xf(fmt, 0, fl, 1, "right", { indent: 1 }))),
  // 70-73 report total row: label, money, whole, decimal
  xf(0, 1, 8, 2, "left", { indent: 1 }), xf(167, 1, 8, 2, "right", { indent: 1 }), xf(166, 1, 8, 2, "right", { indent: 1 }), xf(167, 1, 8, 2, "right", { indent: 1 }),
  // 74-75 report dates
  ...[0, 14].map((fl) => xf(168, 0, fl, 1, "left", { indent: 1 })),
];
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${NUMFMTS}<fonts count="${FONTS.length}">${FONTS.join("")}</fonts><fills count="${FILLS.length}">${FILLS.join("")}</fills><borders count="${BORDERS.length}">${BORDERS.join("")}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${XFS.length}">${XFS.join("")}</cellXfs></styleSheet>`;

export function buildXlsx(sheets: Sheet[]): Uint8Array {
  const enc = new TextEncoder();
  const used = new Set<string>();
  const names = sheets.map((s) => sheetName(s.name, used));
  const files: Array<{ name: string; data: Uint8Array }> = [
    {
      name: "[Content_Types].xml",
      data: enc.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets
          .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
          .join("")}</Types>`
      ),
    },
    {
      name: "_rels/.rels",
      data: enc.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`
      ),
    },
    {
      name: "xl/workbook.xml",
      data: enc.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names
          .map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
          .join("")}</sheets></workbook>`
      ),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: enc.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
          .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
          .join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`
      ),
    },
    {
      name: "xl/styles.xml",
      data: enc.encode(
        STYLES
      ),
    },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: enc.encode(sheetXml(s)) })),
  ];
  return zipStore(files);
}
