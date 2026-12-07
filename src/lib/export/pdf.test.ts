import { Prisma } from "@prisma/client";
import { buildInvoiceView } from "@/lib/invoice";
import { describe, expect, it } from "vitest";
import { buildInvoicePdf, buildTablesPdf, fitText, pdfSafe, textWidth } from "./pdf";

const asText = (b: Uint8Array) => Buffer.from(b).toString("latin1");

describe("pdf writer", () => {
  it("replaces characters the built-in font cannot show", () => {
    expect(pdfSafe("৳1,200.00 – Rahim’s")).toBe("Tk 1,200.00 - Rahim's");
    expect(pdfSafe("বাংলা")).toBe("?????");
  });

  it("truncates long text to the column width", () => {
    const out = fitText("A very long product name that cannot fit", 60, 9);
    expect(out.endsWith("...")).toBe(true);
    expect(textWidth(out, 9)).toBeLessThanOrEqual(60);
  });

  it("builds a valid multi-page table PDF", () => {
    const rows = Array.from({ length: 80 }, (_, i) => [`INV-${i}`, `Customer ${i} (with parentheses)`, `${i * 100}.00`]);
    const pdf = buildTablesPdf(
      [{ title: "Sales", columns: [{ label: "Invoice", align: "left" }, { label: "Customer", align: "left" }, { label: "Total", align: "right" }], rows, totals: ["", "Total", "999.00"] }],
      { business: "SPC Dealership", subtitle: "This month" }
    );
    const text = asText(pdf);
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    const pages = (text.match(/\/Type \/Page /g) ?? []).length;
    expect(pages).toBeGreaterThan(1);
    expect(text).toContain(`/Count ${pages}`);
    expect(text).toContain("Page 1 of");
    expect(text).toContain(String.raw`\(with parentheses\)`);
  });

  it("builds an invoice PDF with the totals", () => {
    const pdf = buildInvoicePdf(
      buildInvoiceView(
        {
          invoiceNo: "SPC-2026-0001",
          date: "04 Dec 2026",
          status: "APPROVED",
          note: null,
          subtotal: new Prisma.Decimal(1200),
          discount: new Prisma.Decimal(0),
          total: new Prisma.Decimal(1200),
          paidAmount: new Prisma.Decimal(500),
          customer: { name: "Rahim Traders", phone: "01800000000", address: null },
          items: [
            {
              batch: "B1",
              quantity: new Prisma.Decimal(24),
              priceBasis: "SQFT",
              unitsPerBox: new Prisma.Decimal(10),
              sqftPerBox: new Prisma.Decimal(25),
              unitPrice: new Prisma.Decimal(20),
              discount: new Prisma.Decimal(0),
              lineTotal: new Prisma.Decimal(1200),
              variant: { sku: "SPC-101", product: { name: "Oak" } },
            },
          ],
        },
        { businessName: "Stonex", tagline: null, address: "Dhaka", phone: "01700000000", website: null, bankDetails: "City Bank\nA/C 123", signatoryName: "Karim", signatoryTitle: "Project Manager", signatoryPhone: null, currency: "BDT" }
      )
    );
    const text = asText(pdf);
    expect(text).toContain("SPC-2026-0001");
    expect(text).toContain("Rahim Traders");
    expect(text).toContain("700.00");
    expect(text).toContain("STONEX");
    expect(text).toContain("60 sq ft");
    expect(text).toContain("24 pcs");
    expect(text).toContain("TOTAL QUANTITY");
    expect(text).toContain("For Stonex");
    expect(text).toContain("One Thousand Two Hundred Taka Only");
    // The business logo is embedded as a JPEG image and drawn on the first page.
    expect(text).toContain("/Subtype /Image");
    expect(text).toContain("/Filter /DCTDecode");
    expect(text).toContain("/Im1 Do");
    // The declared stream length matches the real JPEG, so the xref offsets after it stay valid.
    const dict = text.slice(text.indexOf("/Subtype /Image"));
    const declared = Number(/\/Length (\d+) >>/.exec(dict)![1]);
    const begin = dict.indexOf("stream\n") + "stream\n".length;
    expect(dict.slice(begin + declared, begin + declared + "\nendstream".length)).toBe("\nendstream");
  });

  it("shows sq ft for piece-priced lines that have a sq ft size, and totals both units", () => {
    const line = (basis: "PIECE" | "SQFT", qty: number, sqftPerBox: number) => ({
      batch: "B1",
      quantity: new Prisma.Decimal(qty),
      priceBasis: basis,
      unitsPerBox: new Prisma.Decimal(12),
      sqftPerBox: new Prisma.Decimal(sqftPerBox),
      unitPrice: new Prisma.Decimal(10),
      discount: new Prisma.Decimal(0),
      lineTotal: new Prisma.Decimal(qty * 10),
      variant: { sku: "X", product: { name: "Panel" } },
    });
    const view = buildInvoiceView(
      {
        invoiceNo: "STX-1", date: "07 Dec 2026", status: "APPROVED", note: null,
        subtotal: new Prisma.Decimal(0), discount: new Prisma.Decimal(0), total: new Prisma.Decimal(0), paidAmount: new Prisma.Decimal(0),
        customer: { name: "A", phone: null, address: null },
        // 2.5 sq ft per piece (30 per box of 12); sq ft per box 1 = no sq ft size.
        items: [line("PIECE", 320, 30), line("SQFT", 24, 30), line("PIECE", 5, 1)],
      },
      null
    );
    expect(view.rows.map((r) => [r.qty, r.qtySub])).toEqual([
      ["320 pcs", "800 sq ft"],
      ["60 sq ft", "24 pcs"],
      ["5 pcs", null],
    ]);
    expect(view.totalQty).toEqual({ pcs: "349 pcs", sqft: "860 sq ft" });
  });
});
