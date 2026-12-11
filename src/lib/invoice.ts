import { Prisma } from "@prisma/client";
import { UNNAMED_BUYER } from "@/lib/walk-in";
import { hasSqftSize, sqftOf, type PriceBasis } from "@/lib/entries/lines";

/**
 * Everything printed on a sale invoice, as display strings. One builder feeds both the printable
 * page and the PDF so the two never drift apart. Never contains cost.
 */
export interface InvoiceView {
  business: string;
  tagline: string | null;
  address: string | null;
  phone: string | null;
  website: string | null;
  invoiceNo: string;
  date: string;
  cancelled: boolean;
  /** "Tk" or "USD": used in column headings and totals labels. */
  cur: string;
  customer: { name: string; phone: string | null; address: string | null };
  rows: Array<{
    sl: number;
    description: string;
    /** SKU, batch, line discount. */
    detail: string;
    /** The billed quantity: "300 sq ft" for sq-ft products, "120 pcs" otherwise. */
    qty: string;
    /** The second unit under it: pieces for sq-ft lines, sq ft for piece lines that have a sq ft size. */
    qtySub: string | null;
    rate: string;
    rateUnit: string;
    amount: string;
  }>;
  /** "320 pcs" and, when any item has a sq ft size, "800 sq ft". */
  totalQty: { pcs: string; sqft: string | null };
  /** Shown only when there is a discount. */
  subtotal: string | null;
  discount: string | null;
  total: string;
  /** "Advance" when only money taken at sale counts; "Paid" once later payments come in. */
  paidLabel: string;
  paid: string;
  /** Discount given when the customer paid: shown only when there is one. */
  paymentDiscount: string | null;
  balance: string;
  inWords: string;
  bank: string[];
  signatory: { name: string | null; title: string | null; phone: string | null };
  note: string | null;
}

/** Blank rows the item table is padded to, like a printed invoice book. */
export const INVOICE_MIN_ROWS = 10;

type Dec = Prisma.Decimal;

export interface InvoiceSource {
  invoiceNo: string;
  date: string;
  status: string;
  note: string | null;
  subtotal: Dec;
  discount: Dec;
  total: Dec;
  paidAmount: Dec;
  /** What actually settled the invoice (see invoiceSettlement); without it only the at-sale advance counts. */
  settlement?: { paid: Dec; paymentDiscount: Dec; due: Dec; paidLater: boolean } | null;
  customer: { name: string; phone: string | null; address: string | null; isWalkIn?: boolean };
  /** Retail (walk-in) buyer, printed instead of the built-in walk-in customer. */
  buyerName?: string | null;
  buyerPhone?: string | null;
  buyerAddress?: string | null;
  items: Array<{
    batch: string;
    quantity: Dec;
    priceBasis: PriceBasis;
    unitsPerBox: Dec;
    sqftPerBox: Dec;
    unitPrice: Dec;
    discount: Dec;
    lineTotal: Dec;
    variant: { sku: string; product: { name: string } };
  }>;
}

export interface InvoiceSettings {
  businessName: string;
  tagline: string | null;
  address: string | null;
  phone: string | null;
  website: string | null;
  bankDetails: string | null;
  signatoryName: string | null;
  signatoryTitle: string | null;
  signatoryPhone: string | null;
  currency: string;
}

export function buildInvoiceView(sale: InvoiceSource, s: InvoiceSettings | null): InvoiceView {
  const usd = s?.currency === "USD";
  // Taka amounts group in lakhs (1,20,000.00), as on printed invoices in Bangladesh.
  const num = (d: Dec | number) =>
    Number(d).toLocaleString(usd ? "en-US" : "en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const count = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const st = sale.status === "CANCELLED" ? null : (sale.settlement ?? null);
  const paid = st ? st.paid : sale.paidAmount;
  const balance = st ? st.due : sale.total.minus(sale.paidAmount);
  const hasDiscount = !sale.discount.isZero();
  const sqftOfLine = (i: InvoiceSource["items"][number]) =>
    hasSqftSize(i.unitsPerBox, i.sqftPerBox) ? sqftOf(i.quantity, i.unitsPerBox, i.sqftPerBox).toDecimalPlaces(2).toNumber() : null;
  const sqftLines = sale.items.map(sqftOfLine).filter((x): x is number => x !== null);
  const totalPcs = sale.items.reduce((a, i) => a + i.quantity.toNumber(), 0);

  return {
    business: s?.businessName || "STONEXT",
    tagline: s?.tagline || null,
    address: s?.address || null,
    phone: s?.phone || null,
    website: s?.website || null,
    invoiceNo: sale.invoiceNo,
    date: sale.date,
    cancelled: sale.status === "CANCELLED",
    cur: usd ? "USD" : "Tk",
    customer: sale.customer.isWalkIn
      ? { name: sale.buyerName || UNNAMED_BUYER, phone: sale.buyerPhone ?? null, address: sale.buyerAddress ?? null }
      : { name: sale.customer.name, phone: sale.customer.phone, address: sale.customer.address },
    rows: sale.items.map((i, idx) => {
      const pcs = `${count(i.quantity.toNumber())} pcs`;
      const sqft = i.priceBasis === "SQFT";
      const area = sqftOfLine(i);
      return {
        sl: idx + 1,
        description: i.variant.product.name,
        detail: [i.variant.sku, i.batch && `Batch ${i.batch}`, !i.discount.isZero() && `Less ${num(i.discount)}`].filter(Boolean).join(" · "),
        qty: sqft ? `${count(sqftOf(i.quantity, i.unitsPerBox, i.sqftPerBox).toDecimalPlaces(2).toNumber())} sq ft` : pcs,
        qtySub: sqft ? pcs : area !== null ? `${count(area)} sq ft` : null,
        rate: num(i.unitPrice),
        rateUnit: sqft ? "per sq ft" : "per pc",
        amount: num(i.lineTotal),
      };
    }),
    totalQty: {
      pcs: `${count(totalPcs)} pcs`,
      sqft: sqftLines.length ? `${count(sqftLines.reduce((a, b) => a + b, 0))} sq ft` : null,
    },
    subtotal: hasDiscount ? num(sale.subtotal) : null,
    discount: hasDiscount ? num(sale.discount) : null,
    total: num(sale.total),
    paidLabel: st?.paidLater ? "Paid" : "Advance",
    paid: num(paid),
    paymentDiscount: st && st.paymentDiscount.gt(0) ? num(st.paymentDiscount) : null,
    balance: num(balance),
    inWords: amountInWords(sale.total.toNumber(), usd),
    bank: (s?.bankDetails ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean),
    signatory: { name: s?.signatoryName || null, title: s?.signatoryTitle || null, phone: s?.signatoryPhone || null },
    note: sale.note,
  };
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function belowHundred(n: number): string {
  return n < 20 ? ONES[n]! : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`;
}

function belowThousand(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? `${ONES[h]} Hundred` : "", r ? belowHundred(r) : ""].filter(Boolean).join(" ");
}

/** Whole amount in words: Taka uses crore / lakh / thousand ("One Lakh Twenty Thousand Taka Only"). */
export function amountInWords(amount: number, usd = false): string {
  const whole = Math.floor(Math.abs(amount) + 1e-9);
  const cents = Math.round((Math.abs(amount) - whole) * 100);
  const parts: string[] = [];
  if (usd) {
    let n = whole;
    for (const [size, name] of [[1e9, "Billion"], [1e6, "Million"], [1e3, "Thousand"]] as const) {
      if (n >= size) {
        parts.push(`${belowThousand(Math.floor(n / size))} ${name}`);
        n %= size;
      }
    }
    if (n) parts.push(belowThousand(n));
  } else {
    let n = whole;
    const crore = Math.floor(n / 1e7);
    n %= 1e7;
    if (crore) parts.push(`${crore >= 1000 ? amountInWords(crore).replace(/ Taka Only$/, "") : belowThousand(crore)} Crore`);
    for (const [size, name] of [[1e5, "Lakh"], [1e3, "Thousand"]] as const) {
      if (n >= size) {
        parts.push(`${belowHundred(Math.floor(n / size))} ${name}`);
        n %= size;
      }
    }
    if (n) parts.push(belowThousand(n));
  }
  const words = parts.join(" ") || "Zero";
  const unit = usd ? "Dollars" : "Taka";
  const fraction = cents ? ` and ${belowHundred(cents)} ${usd ? "Cents" : "Paisa"}` : "";
  return `${words} ${unit}${fraction} Only`;
}
