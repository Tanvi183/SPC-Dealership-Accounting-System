import { prisma } from "@/lib/prisma";
import { actionLabel, entityLabel } from "@/lib/audit-labels";
import { auditRefKey, auditRefs } from "@/lib/audit-refs";
import type { DateRange } from "@/lib/finance";

/** Extra dashboard breakdowns (System Design 4.10). Approved entries only; amounts as numbers for display. */

export interface Ranked {
  label: string;
  value: number;
  extra?: number;
}

const num = (v: { toNumber(): number } | null | undefined) => (v ? v.toNumber() : 0);
const top = (m: Map<string, Ranked>, n = 5) => [...m.values()].sort((a, b) => b.value - a.value).slice(0, n);

function dateWhere(r?: DateRange) {
  return r ? { entryDate: { gte: r.start, lt: r.endExclusive } } : {};
}

export async function topProductsAndCategories(r?: DateRange) {
  const items = await prisma.saleItem.findMany({
    where: { sale: { status: "APPROVED", ...dateWhere(r) } },
    select: {
      quantity: true,
      lineTotal: true,
      variant: { select: { product: { select: { id: true, code: true, name: true, category: { select: { id: true, name: true } } } } } },
    },
  });
  const products = new Map<string, Ranked>();
  const categories = new Map<string, Ranked>();
  for (const i of items) {
    const p = i.variant.product;
    // Many products share a name (one per design), so the code leads.
    const a = products.get(p.id) ?? { label: `${p.code} · ${p.name}`, value: 0, extra: 0 };
    a.value += num(i.lineTotal);
    a.extra = (a.extra ?? 0) + num(i.quantity);
    products.set(p.id, a);
    const c = categories.get(p.category.id) ?? { label: p.category.name, value: 0, extra: 0 };
    c.value += num(i.lineTotal);
    c.extra = (c.extra ?? 0) + num(i.quantity);
    categories.set(p.category.id, c);
  }
  // Goods that came back come off what was sold (same invoices as above).
  const returned = await prisma.saleReturnItem.findMany({
    where: { saleReturn: { status: "APPROVED", sale: { status: "APPROVED", ...dateWhere(r) } } },
    select: {
      quantity: true,
      lineTotal: true,
      variant: { select: { product: { select: { id: true, category: { select: { id: true } } } } } },
    },
  });
  for (const i of returned) {
    const p = i.variant.product;
    for (const [m, id] of [[products, p.id], [categories, p.category.id]] as const) {
      const a = m.get(id);
      if (!a) continue;
      a.value -= num(i.lineTotal);
      a.extra = (a.extra ?? 0) - num(i.quantity);
    }
  }
  const sold = (m: Map<string, Ranked>) => new Map([...m].filter(([, a]) => a.value > 0.005));
  return { products: top(sold(products)), categories: top(sold(categories)) };
}

export async function purchasesBySupplier(r?: DateRange): Promise<Ranked[]> {
  const groups = await prisma.stockIn.groupBy({ by: ["supplierId"], where: { status: "APPROVED", ...dateWhere(r) }, _sum: { subtotal: true } });
  if (!groups.length) return [];
  const names = await prisma.supplier.findMany({ where: { id: { in: groups.map((g) => g.supplierId) } }, select: { id: true, name: true } });
  const name = new Map(names.map((s) => [s.id, s.name]));
  return groups
    .map((g) => ({ label: name.get(g.supplierId) ?? "?", value: num(g._sum.subtotal) }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 5);
}

export async function returnsGoodVsDamaged(r?: DateRange) {
  const groups = await prisma.saleReturnItem.groupBy({
    by: ["condition"],
    where: { saleReturn: { status: "APPROVED", ...dateWhere(r) } },
    _sum: { quantity: true, lineTotal: true },
  });
  const pick = (c: "GOOD" | "DAMAGED") => {
    const g = groups.find((x) => x.condition === c);
    return { pieces: num(g?._sum.quantity), value: num(g?._sum.lineTotal) };
  };
  return { good: pick("GOOD"), damaged: pick("DAMAGED") };
}

export async function expenseSplit(r?: DateRange): Promise<Ranked[]> {
  const [groups, cats] = await Promise.all([
    prisma.expense.groupBy({ by: ["categoryId"], where: { status: "APPROVED", ...dateWhere(r) }, _sum: { amount: true } }),
    prisma.expenseCategory.findMany({ select: { id: true, name: true } }),
  ]);
  const name = new Map(cats.map((c) => [c.id, c.name]));
  return groups.map((g) => ({ label: name.get(g.categoryId) ?? "?", value: num(g._sum.amount) })).sort((a, b) => b.value - a.value).slice(0, 6);
}

export async function topDebtors(dues: Map<string, { due: { gt(n: number): boolean; toNumber(): number } }>): Promise<Ranked[]> {
  const owing = [...dues.entries()].filter(([, b]) => b.due.gt(0)).sort((a, b) => b[1].due.toNumber() - a[1].due.toNumber()).slice(0, 5);
  if (!owing.length) return [];
  const names = await prisma.customer.findMany({ where: { id: { in: owing.map(([id]) => id) } }, select: { id: true, name: true } });
  const name = new Map(names.map((c) => [c.id, c.name]));
  return owing.map(([id, b]) => ({ label: name.get(id) ?? "?", value: b.due.toNumber() }));
}

export async function recentActivity() {
  const rows = await prisma.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 8, select: { id: true, action: true, entity: true, entityId: true, userId: true, createdAt: true, user: { select: { name: true } } } });
  const refs = await auditRefs(rows);
  return rows.map((r) => {
    // "Signed in" needs no "User · <same person>" after it.
    const self = r.entity === "User" && r.entityId === r.userId;
    const ref = r.entityId && !self ? refs.get(auditRefKey(r.entity, r.entityId)) : undefined;
    return { id: r.id, createdAt: r.createdAt, who: r.user?.name ?? "System", what: actionLabel(r.action), record: self ? "" : entityLabel(r.entity), ref: ref ?? null };
  });
}

export async function damagedStock(values: Array<{ variantId: string; bucket: string; quantity: { gt(n: number): boolean; toNumber(): number }; value: { toNumber(): number } }>) {
  const bad = values.filter((v) => v.bucket === "DAMAGED" && v.quantity.gt(0));
  if (!bad.length) return [];
  const variants = await prisma.variant.findMany({ where: { id: { in: bad.map((b) => b.variantId) } }, select: { id: true, sku: true, product: { select: { name: true } } } });
  const info = new Map(variants.map((v) => [v.id, v]));
  return bad
    .map((b) => ({ id: b.variantId, sku: info.get(b.variantId)?.sku ?? "?", name: info.get(b.variantId)?.product.name ?? "", pieces: b.quantity.toNumber(), value: b.value.toNumber() }))
    .sort((a, b) => b.pieces - a.pieces)
    .slice(0, 6);
}
