import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ZERO, sum } from "@/lib/money";
import { hasValidUnitsPerBox, isVariantLow } from "@/lib/ledger";
import { stockValues } from "@/lib/finance";
import { piecesToSqft, usesSqft } from "@/components/sqft-badge";

/** The Current Stock page's filters (also used by its PDF / Excel export). */
export interface StockListFilters {
  q: string;
  /** "" (all), "instock", "low", "out" or "damaged". */
  filter: string;
  categoryId: string;
}

export const STOCK_FILTER_LABEL: Record<string, string> = {
  instock: "In stock",
  low: "Low stock",
  out: "Out of stock",
  damaged: "Has damaged stock",
};

export type StockStatus = "FIX_UNITS" | "INACTIVE" | "OUT" | "LOW" | "IN_STOCK";

export const STOCK_STATUS_LABEL: Record<StockStatus, string> = {
  FIX_UNITS: "Fix pcs/box",
  INACTIVE: "Inactive",
  OUT: "Out",
  LOW: "Low",
  IN_STOCK: "In stock",
};

export function readStockFilters(sp: Record<string, string | undefined>): StockListFilters {
  const filter = sp.filter ?? "";
  return { q: sp.q?.trim() ?? "", filter: filter in STOCK_FILTER_LABEL ? filter : "", categoryId: sp.categoryId ?? "" };
}

/**
 * Every product's stock, computed only from approved ledger movements (stock is never edited
 * directly), with its moving-average value. Shared by the Current Stock page and its export, so
 * both always show the same rows and totals.
 */
export async function loadStockList(f: StockListFilters) {
  const where: Prisma.VariantWhereInput = {
    deletedAt: null,
    product: { deletedAt: null, ...(f.categoryId ? { categoryId: f.categoryId } : {}) },
    ...(f.q
      ? {
          OR: [
            { sku: { contains: f.q, mode: "insensitive" } },
            { product: { name: { contains: f.q, mode: "insensitive" } } },
            { product: { code: { contains: f.q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };

  const [variants, values] = await Promise.all([
    prisma.variant.findMany({
      where,
      orderBy: [{ product: { name: "asc" } }, { sku: "asc" }],
      select: {
        id: true,
        sku: true,
        attributes: true,
        unitsPerBox: true,
        sqftPerBox: true,
        lowStockLevel: true,
        isActive: true,
        product: { select: { name: true, code: true, category: { select: { name: true } } } },
      },
    }),
    stockValues(),
  ]);

  const key = (id: string, b: string) => `${id}|${b}`;
  const byKey = new Map(values.map((v) => [key(v.variantId, v.bucket), v]));
  const rows = variants
    .map((v) => {
      const sell = byKey.get(key(v.id, "SELLABLE"));
      const dmg = byKey.get(key(v.id, "DAMAGED"));
      const sellQty = sell?.quantity ?? ZERO;
      const low = isVariantLow(sellQty, v);
      const badUnits = !hasValidUnitsPerBox(v);
      // Sq ft only for items that have it set (sq ft per box left blank is stored as 1).
      const sqftSize = usesSqft({ sqftPerBox: Number(v.sqftPerBox), unitsPerBox: Number(v.unitsPerBox) })
        ? { sqftPerBox: Number(v.sqftPerBox), unitsPerBox: Number(v.unitsPerBox) }
        : null;
      const status: StockStatus = badUnits ? "FIX_UNITS" : !v.isActive ? "INACTIVE" : sellQty.lte(0) ? "OUT" : low ? "LOW" : "IN_STOCK";
      return {
        ...v,
        sellQty,
        sellValue: sell?.value ?? ZERO,
        dmgQty: dmg?.quantity ?? ZERO,
        dmgValue: dmg?.value ?? ZERO,
        low,
        badUnits,
        sqftSize,
        status,
      };
    })
    .filter((r) => {
      if (f.filter === "low") return r.low && r.isActive;
      if (f.filter === "out") return r.sellQty.lte(0);
      if (f.filter === "damaged") return r.dmgQty.gt(0);
      if (f.filter === "instock") return r.sellQty.gt(0);
      return true;
    });

  const sqftRows = rows.filter((r) => r.sqftSize);
  const totals = {
    sellValue: sum(rows.map((r) => r.sellValue)),
    dmgValue: sum(rows.map((r) => r.dmgValue)),
    lowCount: rows.filter((r) => r.low && r.isActive).length,
    pieces: sum(rows.map((r) => r.sellQty)),
    damagedPieces: sum(rows.map((r) => r.dmgQty)),
    hasSqft: sqftRows.length > 0,
    sqft: sqftRows.reduce((a, r) => a + piecesToSqft(r.sellQty.toNumber(), r.sqftSize!), 0),
  };
  return { rows, totals };
}

export type StockListRow = Awaited<ReturnType<typeof loadStockList>>["rows"][number];
