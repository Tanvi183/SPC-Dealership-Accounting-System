import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  variant: { findMany: vi.fn() },
  stockMovement: { groupBy: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

import { describeAttributes, matchRank, parseSearchTerms, searchStock, stockStatus } from "./stock-lookup";
import { dec } from "./money";

describe("stock lookup helpers", () => {
  it("splits searches into lowercase words and caps them", () => {
    expect(parseSearchTerms("  Grey   TILE ")).toEqual(["grey", "tile"]);
    expect(parseSearchTerms("   ")).toEqual([]);
    expect(parseSearchTerms("a b c d e f g")).toHaveLength(5);
    expect(parseSearchTerms("x".repeat(100))[0]).toHaveLength(40);
  });

  it("ranks exact code/SKU first, then prefix, contains, then name", () => {
    const item = (productCode: string, sku: string, productName: string) => ({ productCode, sku, productName });
    const exact = matchRank("tl-101", item("TL-101", "TL-101-A", "Grey Tile"));
    const exactSku = matchRank("tl-101-a", item("TL-101", "TL-101-A", "Grey Tile"));
    const prefix = matchRank("tl-1", item("TL-101", "TL-101-A", "Grey Tile"));
    const contains = matchRank("101", item("TL-101", "TL-101-A", "Grey Tile"));
    const namePrefix = matchRank("grey", item("TL-101", "TL-101-A", "Grey Tile"));
    const nameContains = matchRank("tile", item("TL-101", "TL-101-A", "Grey Tile"));
    expect([exact, exactSku]).toEqual([0, 0]);
    expect(prefix).toBe(1);
    expect(contains).toBe(2);
    expect(namePrefix).toBe(3);
    expect(nameContains).toBe(4);
  });

  it("derives stock status from available vs low-stock level", () => {
    // low-stock level is in boxes; stock is in pieces (10 pcs per box)
    const config = { unitsPerBox: 10, sqftPerBox: "21.5" };
    expect(stockStatus(dec(0), dec(10), config)).toBe("OUT");
    expect(stockStatus(dec(-1), dec(10), config)).toBe("OUT");
    expect(stockStatus(dec(100), dec(10), config)).toBe("LOW");
    expect(stockStatus(dec(101), dec(10), config)).toBe("IN_STOCK");
  });

  it("describes variant attributes", () => {
    expect(describeAttributes({ size: "60x60", color: "Grey" })).toBe("60x60 · Grey");
    expect(describeAttributes({})).toBe("");
    expect(describeAttributes(null)).toBe("");
    expect(describeAttributes(["a"])).toBe("");
  });
});

describe("searchStock", () => {
  const variant = (id: string, code: string, sku: string, name: string, low = 10) => ({
    id,
    sku,
    attributes: { size: "60x60" },
    unitsPerBox: "10",
    sqftPerBox: "10.7639",
    sellingPrice: "1200",
    lowStockLevel: String(low),
    product: { code, name, category: { name: "Tiles" } },
  });

  beforeEach(() => {
    prismaMock.variant.findMany.mockReset();
    prismaMock.stockMovement.groupBy.mockReset();
  });

  it("does not touch the database for an empty search", async () => {
    const res = await searchStock("   ");
    expect(res.results).toEqual([]);
    expect(prismaMock.variant.findMany).not.toHaveBeenCalled();
  });

  it("puts the exact code first, sums batches and reports status", async () => {
    prismaMock.variant.findMany.mockResolvedValue([
      variant("v2", "TL-1010", "TL-1010-A", "Marble"),
      variant("v1", "TL-101", "TL-101-A", "Grey Tile", 10),
    ]);
    prismaMock.stockMovement.groupBy.mockResolvedValue([
      { variantId: "v1", batch: "B1", _sum: { quantity: "60" } },
      { variantId: "v1", batch: "B2", _sum: { quantity: "25" } },
      { variantId: "v1", batch: "B3", _sum: { quantity: "0" } },
    ]);
    const res = await searchStock("tl-101");
    expect(res.results.map((r) => r.variantId)).toEqual(["v1", "v2"]);
    const [first, second] = res.results;
    expect(first.available).toBe("85");
    expect(first.availableLabel).toBe("8 box + 5 pcs");
    expect(first.availableSqft).toBe("91.49");
    expect(first.status).toBe("LOW");
    expect(first.batches).toEqual([
      { batch: "B1", quantity: "60", label: "6 box" },
      { batch: "B2", quantity: "25", label: "2 box + 5 pcs" },
    ]);
    expect(first.attributes).toBe("60x60");
    expect(second.available).toBe("0");
    expect(second.status).toBe("OUT");
    // never exposes cost data
    expect(JSON.stringify(res)).not.toMatch(/purchase/i);
    // only sellable, non-archived stock is counted
    expect(prismaMock.stockMovement.groupBy.mock.calls[0][0].where.bucket).toBe("SELLABLE");
    expect(prismaMock.variant.findMany.mock.calls[0][0].where).toMatchObject({ isActive: true, deletedAt: null });
  });

  it("flags truncated results", async () => {
    const many = Array.from({ length: 25 }, (_, i) => variant(`v${i}`, `C${String(i).padStart(2, "0")}`, `S${i}`, "Tile"));
    prismaMock.variant.findMany.mockResolvedValue(many);
    prismaMock.stockMovement.groupBy.mockResolvedValue([]);
    const res = await searchStock("tile");
    expect(res.results).toHaveLength(20);
    expect(res.truncated).toBe(true);
  });
});
