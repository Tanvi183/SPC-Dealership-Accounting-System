import { prisma } from "@/lib/prisma";
import { REPORTS } from "@/lib/reports";
import { formatCurrency } from "@/lib/format";
import { fieldLabel } from "@/lib/audit-labels";

export interface AuditRef {
  label: string;
  href?: string;
}

/** Downloads logged with a list page's name rather than a report key. */
const LIST_EXPORTS: Record<string, string> = {
  customers: "Customers list",
  dashboard: "Dashboard",
  discounts: "Discounts list",
  expenses: "Expenses list",
  "investment-money": "Investment & money list",
  payments: "Payments list",
  returns: "Returns list",
  sales: "Sales list",
  stock: "Stock list",
  "stock-adjustments": "Stock adjustments list",
  "stock-in": "Stock-in list",
};

export const auditRefKey = (entity: string, id: string) => `${entity}:${id}`;

/**
 * Names (invoice no., GRN, customer name, SKU...) and pages for the records a page of audit
 * entries points at, so the log reads "Invoice STX-2026-000005" instead of an internal ID.
 * Records that no longer exist (deleted forever) are simply left out.
 */
export async function auditRefs(logs: Array<{ entity: string; entityId: string | null }>): Promise<Map<string, AuditRef>> {
  const ids = (entity: string) => [...new Set(logs.filter((l) => l.entity === entity && l.entityId).map((l) => l.entityId!))];
  const any = (entity: string) => ids(entity).length > 0;
  const out = new Map<string, AuditRef>();
  const put = (entity: string, id: string, label: string, href?: string) => out.set(auditRefKey(entity, id), { label, href });

  const [sales, stockIns, returns, adjustments, payments, expenses, customers, suppliers, products, variants, categories, expenseCats, users] = await Promise.all([
    any("Sale") ? prisma.sale.findMany({ where: { id: { in: ids("Sale") } }, select: { id: true, invoiceNo: true } }) : [],
    any("StockIn") ? prisma.stockIn.findMany({ where: { id: { in: ids("StockIn") } }, select: { id: true, documentNo: true } }) : [],
    any("SaleReturn") ? prisma.saleReturn.findMany({ where: { id: { in: ids("SaleReturn") } }, select: { id: true, documentNo: true } }) : [],
    any("StockAdjustment") ? prisma.stockAdjustment.findMany({ where: { id: { in: ids("StockAdjustment") } }, select: { id: true, documentNo: true } }) : [],
    any("Payment")
      ? prisma.payment.findMany({
          where: { id: { in: ids("Payment") } },
          select: { id: true, amount: true, customer: { select: { name: true } }, supplier: { select: { name: true } } },
        })
      : [],
    any("Expense") ? prisma.expense.findMany({ where: { id: { in: ids("Expense") } }, select: { id: true, amount: true, category: { select: { name: true } } } }) : [],
    any("Customer") ? prisma.customer.findMany({ where: { id: { in: ids("Customer") } }, select: { id: true, name: true } }) : [],
    any("Supplier") ? prisma.supplier.findMany({ where: { id: { in: ids("Supplier") } }, select: { id: true, name: true } }) : [],
    any("Product") ? prisma.product.findMany({ where: { id: { in: ids("Product") } }, select: { id: true, code: true, name: true } }) : [],
    any("Variant") ? prisma.variant.findMany({ where: { id: { in: ids("Variant") } }, select: { id: true, sku: true } }) : [],
    any("Category") ? prisma.category.findMany({ where: { id: { in: ids("Category") } }, select: { id: true, name: true } }) : [],
    any("ExpenseCategory") ? prisma.expenseCategory.findMany({ where: { id: { in: ids("ExpenseCategory") } }, select: { id: true, name: true } }) : [],
    any("User") ? prisma.user.findMany({ where: { id: { in: ids("User") } }, select: { id: true, name: true } }) : [],
  ]);
  const tk = (v: Parameters<typeof formatCurrency>[0]) => formatCurrency(v, "BDT");

  for (const s of sales) put("Sale", s.id, s.invoiceNo ?? "Draft invoice", `/sales/${s.id}`);
  for (const s of stockIns) put("StockIn", s.id, s.documentNo ?? "Draft stock in", `/stock-in/${s.id}`);
  for (const r of returns) put("SaleReturn", r.id, r.documentNo ?? "Draft return", `/returns/${r.id}`);
  for (const a of adjustments) put("StockAdjustment", a.id, a.documentNo ?? "Draft adjustment", `/stock-adjustments/${a.id}`);
  for (const p of payments) put("Payment", p.id, `${p.customer?.name ?? p.supplier?.name ?? "Payment"} · ${tk(p.amount)}`, `/payments/${p.id}`);
  for (const e of expenses) put("Expense", e.id, `${e.category.name} · ${tk(e.amount)}`, `/expenses/${e.id}`);
  for (const c of customers) put("Customer", c.id, c.name, `/customers/${c.id}`);
  for (const s of suppliers) put("Supplier", s.id, s.name, "/company");
  for (const p of products) put("Product", p.id, `${p.code} · ${p.name}`, "/products");
  for (const v of variants) put("Variant", v.id, v.sku, `/stock/${v.id}`);
  for (const c of categories) put("Category", c.id, c.name, "/products");
  for (const c of expenseCats) put("ExpenseCategory", c.id, c.name, "/expenses");
  for (const u of users) put("User", u.id, u.name, "/users");
  // Downloads: the entity id is the report or list name.
  for (const id of ids("Report")) {
    const r = (REPORTS as Record<string, { title: string } | undefined>)[id];
    // "All reports" downloads log every report key, comma-separated.
    const many = id.includes(",") ? `All reports (${id.split(",").length})` : null;
    put("Report", id, many ?? (r ? `${r.title} report` : id === "all" ? "All reports" : (LIST_EXPORTS[id] ?? fieldLabel(id))));
  }
  // Months are logged by their key (2026-12).
  for (const id of ids("PeriodLock")) if (/^\d{4}-\d{2}$/.test(id)) put("PeriodLock", id, id, "/month-closing");
  return out;
}
