import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { minBalanceFrom, postStockMovements, replaceStockMovementsForSource, reverseStockMovementsForSource } from "./stock-ledger";
import { nextDocumentNumber, formatDocumentNumber } from "./document-numbers";
import { InsufficientStockError, UserFacingError } from "./errors";

interface Row {
  id: string;
  variantId: string;
  batch: string;
  bucket: "SELLABLE" | "DAMAGED";
  type: string;
  quantity: Prisma.Decimal;
  sourceType: string;
  sourceId: string;
  reversalOfId?: string | null;
  createdById: string;
  createdAt: Date;
  movementDate?: Date;
}

const VARIANTS = new Map([
  ["v1", "SPC-101-4MM"],
  ["v2", "SPC-202-5MM"],
]);

let rows: Row[];
let lockedIds: string[][];
let n = 0;

const tx = {
  $queryRaw: vi.fn(async (_strings: TemplateStringsArray, ...values: unknown[]) => {
    const ids = (values[0] as { values: string[] }).values;
    lockedIds.push(ids);
    return ids.filter((id) => VARIANTS.has(id)).map((id) => ({ id, sku: VARIANTS.get(id)! }));
  }),
  stockMovement: {
    aggregate: vi.fn(async ({ where }: { where: { variantId: string; bucket: string; batch?: string } }) => {
      const total = rows
        .filter(
          (r) =>
            r.variantId === where.variantId &&
            r.bucket === where.bucket &&
            (where.batch === undefined || r.batch === where.batch)
        )
        .reduce((acc, r) => acc.plus(r.quantity), new Prisma.Decimal(0));
      return { _sum: { quantity: total } };
    }),
    groupBy: vi.fn(async ({ where }: { where: { variantId: string; bucket: string; batch: string } }) => {
      const byDate = new Map<number, Prisma.Decimal>();
      for (const r of rows) {
        if (r.variantId !== where.variantId || r.bucket !== where.bucket || r.batch !== where.batch) continue;
        const t = (r.movementDate ?? new Date(0)).getTime();
        byDate.set(t, (byDate.get(t) ?? new Prisma.Decimal(0)).plus(r.quantity));
      }
      return [...byDate].map(([t, q]) => ({ movementDate: new Date(t), _sum: { quantity: q } }));
    }),
    createMany: vi.fn(async ({ data }: { data: Array<Omit<Row, "id" | "createdAt">> }) => {
      for (const d of data) rows.push({ ...d, id: `m${++n}`, createdAt: new Date(), quantity: new Prisma.Decimal(d.quantity) });
      return { count: data.length };
    }),
    findMany: vi.fn(async ({ where }: { where: { sourceType: string; sourceId: string } }) =>
      rows.filter(
        (r) =>
          r.sourceType === where.sourceType &&
          r.sourceId === where.sourceId &&
          r.type !== "REVERSAL" &&
          !rows.some((x) => x.reversalOfId === r.id)
      )
    ),
  },
} as never;

const date = new Date("2026-03-05T06:00:00Z");
const stockIn = { sourceType: "StockIn", sourceId: "si-1" };
const sale = { sourceType: "Sale", sourceId: "s-1" };

beforeEach(() => {
  rows = [];
  lockedIds = [];
  vi.clearAllMocks();
});

describe("Stock ledger service (System Design 5.1)", () => {
  it("posts approved movements, normalising batches and locking variants in id order", async () => {
    await postStockMovements(
      tx,
      stockIn,
      [
        { variantId: "v2", batch: " B7 ", type: "STOCK_IN", bucket: "SELLABLE", quantity: "20", movementDate: date, unitCost: "100" },
        { variantId: "v1", batch: "B1", type: "STOCK_IN", bucket: "SELLABLE", quantity: "11", movementDate: date, unitCost: "100" },
      ],
      "adm-1"
    );
    expect(lockedIds).toEqual([["v1", "v2"]]);
    expect(rows.map((r) => [r.variantId, r.batch, r.quantity.toString(), r.sourceType, r.createdById])).toEqual([
      ["v2", "B7", "20", "StockIn", "adm-1"],
      ["v1", "B1", "11", "StockIn", "adm-1"],
    ]);
  });

  it("validates direction, zero and precision before touching the database", async () => {
    const bad = async (m: Record<string, unknown>) =>
      postStockMovements(
        tx,
        sale,
        [{ variantId: "v1", type: "SALE", bucket: "SELLABLE", quantity: "-1", movementDate: date, unitCost: "100", ...m } as never],
        "u"
      );
    await expect(bad({ quantity: "1" })).rejects.toThrow(/must remove stock/);
    await expect(bad({ type: "STOCK_IN", quantity: "-1" })).rejects.toThrow(/must add stock/);
    await expect(bad({ quantity: "0" })).rejects.toThrow(/cannot be zero/);
    await expect(bad({ quantity: "-1.5" })).rejects.toThrow(/whole pieces/);
    await expect(bad({ unitCost: "-1" })).rejects.toThrow(/cannot be negative/);
    await expect(bad({ unitCost: "1.23456" })).rejects.toThrow(/4 decimal places/);
    await expect(bad({ variantId: "ghost" })).rejects.toThrow(/Unknown product/);
    await expect(postStockMovements(tx, sale, [], "u")).rejects.toThrow(UserFacingError);
    expect(rows).toEqual([]);
  });

  it("refuses a sale above available stock per batch, adding up lines of the same batch", async () => {
    await postStockMovements(
      tx,
      stockIn,
      [{ variantId: "v1", batch: "B1", type: "STOCK_IN", bucket: "SELLABLE", quantity: 3, movementDate: date, unitCost: "100" }],
      "adm-1"
    );
    const attempt = postStockMovements(
      tx,
      sale,
      [
        { variantId: "v1", batch: "B1", type: "SALE", bucket: "SELLABLE", quantity: -2, movementDate: date, unitCost: "100" },
        { variantId: "v1", batch: "B1", type: "SALE", bucket: "SELLABLE", quantity: -2, movementDate: date, unitCost: "100" },
      ],
      "adm-1"
    );
    await expect(attempt).rejects.toThrow(InsufficientStockError);
    await expect(attempt).rejects.toThrow(/SPC-101-4MM \(batch B1\) sellable: 3 available, 4 needed/);
    // stock in another batch does not count towards B1
    await expect(
      postStockMovements(
        tx,
        sale,
        [{ variantId: "v1", batch: "B2", type: "SALE", bucket: "SELLABLE", quantity: -1, movementDate: date, unitCost: "100" }],
        "adm-1"
      )
    ).rejects.toThrow(InsufficientStockError);
    expect(rows).toHaveLength(1);

    await postStockMovements(
      tx,
      sale,
      [{ variantId: "v1", batch: "B1", type: "SALE", bucket: "SELLABLE", quantity: -3, movementDate: date, unitCost: "100" }],
      "adm-1"
    );
    expect(rows).toHaveLength(2);
  });

  it("reverses an entry with opposite REVERSAL rows linked to the originals, once", async () => {
    await postStockMovements(
      tx,
      stockIn,
      [{ variantId: "v1", batch: "B1", type: "STOCK_IN", bucket: "SELLABLE", quantity: 10, movementDate: date, unitCost: "100" }],
      "adm-1"
    );
    expect(await reverseStockMovementsForSource(tx, stockIn, "adm-1", date)).toBe(1);
    const reversal = rows.at(-1)!;
    expect(reversal).toMatchObject({ type: "REVERSAL", reversalOfId: rows[0]!.id, sourceId: "si-1" });
    expect(reversal.quantity.toString()).toBe("-10");
    expect(String((reversal as unknown as { unitCost: unknown }).unitCost)).toBe("100");
    expect(await reverseStockMovementsForSource(tx, stockIn, "adm-1", date)).toBe(0);
  });

  it("refuses to reverse a stock-in whose boxes were already sold", async () => {
    await postStockMovements(
      tx,
      stockIn,
      [{ variantId: "v1", batch: "B1", type: "STOCK_IN", bucket: "SELLABLE", quantity: 10, movementDate: date, unitCost: "100" }],
      "adm-1"
    );
    await postStockMovements(
      tx,
      sale,
      [{ variantId: "v1", batch: "B1", type: "SALE", bucket: "SELLABLE", quantity: -8, movementDate: date, unitCost: "100" }],
      "adm-1"
    );
    await expect(reverseStockMovementsForSource(tx, stockIn, "adm-1", date)).rejects.toThrow(
      /2 available, 10 needed/
    );
  });
});

describe("replaceStockMovementsForSource (Admin edits an approved stock-in)", () => {
  const later = new Date("2026-03-09T06:00:00Z");
  const inLine = (quantity: number, unitCost = "100") =>
    [{ variantId: "v1", batch: "B1", type: "STOCK_IN" as const, bucket: "SELLABLE" as const, quantity, movementDate: date, unitCost }];
  const balance = () => rows.filter((r) => r.variantId === "v1").reduce((a, r) => a.plus(r.quantity), new Prisma.Decimal(0)).toString();

  async function delivered10Sold8() {
    await postStockMovements(tx, stockIn, inLine(10), "adm-1");
    await postStockMovements(tx, sale, [{ variantId: "v1", batch: "B1", type: "SALE", bucket: "SELLABLE", quantity: -8, movementDate: later, unitCost: "100" }], "adm-1");
  }

  it("corrects a partly sold delivery: old rows reversed (kept), corrected rows posted", async () => {
    await delivered10Sold8();
    const res = await replaceStockMovementsForSource(tx, stockIn, inLine(12, "95"), "adm-1");
    expect(res).toEqual({ reversed: 1, posted: 1 });
    expect(balance()).toBe("4"); // 12 delivered - 8 sold
    const [orig, , reversal, fixed] = rows;
    expect(reversal).toMatchObject({ type: "REVERSAL", reversalOfId: orig!.id });
    expect(fixed!.quantity.toString()).toBe("12");
    // A second edit reverses only the corrected row, never the original again.
    await replaceStockMovementsForSource(tx, stockIn, inLine(9), "adm-1");
    expect(balance()).toBe("1");
  });

  it("allows lowering it down to exactly what was sold", async () => {
    await delivered10Sold8();
    await replaceStockMovementsForSource(tx, stockIn, inLine(8), "adm-1");
    expect(balance()).toBe("0");
  });

  it("refuses to lower a delivery below what was already sold, changing nothing", async () => {
    await delivered10Sold8();
    const before = rows.length;
    await expect(replaceStockMovementsForSource(tx, stockIn, inLine(7), "adm-1")).rejects.toThrow(InsufficientStockError);
    expect(rows.length).toBe(before);
  });

  it("refuses moving the delivery after a sale that needed it", async () => {
    await delivered10Sold8();
    const afterSale = new Date("2026-03-12T06:00:00Z");
    await expect(
      replaceStockMovementsForSource(tx, stockIn, [{ ...inLine(10)[0]!, movementDate: afterSale }], "adm-1")
    ).rejects.toThrow(InsufficientStockError);
  });
});

describe("Invoice numbers", () => {
  it("formats per-year, zero-padded numbers", () => {
    expect(formatDocumentNumber("SPC", 2026, 123)).toBe("SPC-2026-000123");
  });

  it("increments the counter of the business-local year atomically", async () => {
    const queryRaw = vi.fn(async () => [{ last_number: 7 }]);
    // 00:30 on 1 Jan 2027 in Dhaka is still 2026 in UTC
    const res = await nextDocumentNumber({ $queryRaw: queryRaw } as never, "INVOICE", {
      date: new Date("2026-12-31T18:30:00.000Z"),
      timeZone: "Asia/Dhaka",
      prefix: "SPC",
    });
    expect(res).toEqual({ number: "SPC-2027-000007", year: 2027, sequence: 7 });
    const [strings, key] = queryRaw.mock.calls[0] as unknown as [TemplateStringsArray, string];
    expect(key).toBe("INVOICE:2027");
    expect(strings.join("?")).toMatch(/ON CONFLICT[\s\S]*DO UPDATE/);
  });
});

describe("minBalanceFrom (back-dated outflows)", () => {
  const d = (s: string) => new Date(s);
  const q = (n: number) => new Prisma.Decimal(n);
  const pts = [
    { date: d("2026-03-01"), qty: q(10) }, // stock in
    { date: d("2026-03-10"), qty: q(-8) }, // sale already made
    { date: d("2026-03-20"), qty: q(5) }, // more stock in
  ];
  it("is today's stock for an entry dated after every movement", () => {
    expect(minBalanceFrom(pts, d("2026-03-25")).toString()).toBe("7");
  });
  it("protects later sales from a back-dated sale", () => {
    // On 03-05 there are 10, but the 03-10 sale leaves only 2 until the 03-20 delivery.
    expect(minBalanceFrom(pts, d("2026-03-05")).toString()).toBe("2");
  });
  it("is zero before the first delivery", () => {
    expect(minBalanceFrom(pts, d("2026-02-01")).toString()).toBe("0");
  });
});
