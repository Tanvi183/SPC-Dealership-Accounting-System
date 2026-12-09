import { randomUUID } from "node:crypto";
import { Prisma, type PaymentMethod } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { UserFacingError } from "@/lib/errors";
import { assertPeriodOpen } from "@/lib/period-lock";
import { getBusinessTimeZone } from "@/lib/settings";
import { cashBalances } from "@/lib/finance";
import { PAYMENT_METHOD_LABEL } from "@/lib/entries/lines";
import { approveEntry } from "@/lib/entries/engine";
import "@/lib/entries/handlers";
import type { EntryActor, Tx } from "@/lib/entries/types";
import { ARCHIVE_ACTIONS } from "@/lib/archive";

/**
 * Restore from the Archive (Admin only). A deleted record comes back as a NEW record (new id) built
 * from the copy kept at deletion, so it never collides with the old one's stock history:
 * - Invoice that was approved: restored and approved again through the normal approval, which
 *   re-checks stock, takes the pieces out again and gives it a new invoice number. If that fails
 *   (e.g. the stock is gone) it stays in Pending Approvals with the reason.
 * - Other invoices and stock-ins: restored as Pending, to approve from Pending Approvals.
 * - Investment & money entries: restored as they were (balance re-checked for money going out).
 * Each archive row can be restored once.
 */

type Json = Record<string, unknown>;
export interface RestoreResult {
  entity: "Sale" | "StockIn" | "MoneyEntry";
  newId: string;
  message: string;
  /** Where the restored record lives now. */
  href: string;
}

const WORKFLOW_RESET = {
  status: "PENDING",
  approvedById: null,
  approvedAt: null,
  rejectReason: null,
  cancelledById: null,
  cancelledAt: null,
  cancelReason: null,
} as const;

function omit<T extends Json>(o: T, keys: string[]): Json {
  return Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
}

async function lockArchiveRow(tx: Tx, archiveId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`restore:${archiveId}`}))`;
  const done = await tx.auditLog.findFirst({
    where: { action: "ENTRY_RESTORED", after: { path: ["archiveId"], equals: archiveId } },
    select: { id: true },
  });
  if (done) throw new UserFacingError("This record was already restored.");
}

export async function restoreFromArchive(actor: EntryActor, archiveId: string): Promise<RestoreResult> {
  if (actor.role !== "ADMIN") throw new UserFacingError("Only the Admin can restore deleted records.");
  const log = await prisma.auditLog.findFirst({ where: { id: archiveId, action: { in: [...ARCHIVE_ACTIONS] } } });
  if (!log) throw new UserFacingError("This archive record no longer exists.");
  const before = (log.before ?? {}) as Json;

  if (log.entity === "Sale") return restoreSale(actor, archiveId, before);
  if (log.entity === "StockIn") return restoreStockIn(actor, archiveId, before);
  if (log.entity === "MoneyEntry") return restoreMoneyEntry(actor, archiveId, before);
  throw new UserFacingError("This kind of record cannot be restored.");
}

async function writeRestored(tx: Tx, actor: EntryActor, entity: string, newId: string, archiveId: string, extra: Json = {}) {
  await tx.auditLog.create({
    data: {
      userId: actor.id,
      action: "ENTRY_RESTORED",
      entity,
      entityId: newId,
      after: { archiveId, ...extra } as Prisma.InputJsonValue,
      ip: actor.ip ?? null,
    },
  });
}

function friendly(error: unknown, what: string): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
    throw new UserFacingError(`${what} cannot be restored: something it points to (customer, supplier or product) no longer exists.`);
  }
  throw error;
}

async function restoreSale(actor: EntryActor, archiveId: string, b: Json): Promise<RestoreResult> {
  const wasApproved = b.status === "APPROVED";
  const oldNo = typeof b.invoiceNo === "string" ? b.invoiceNo : null;
  const newId = randomUUID();
  try {
    await prisma.$transaction(async (tx) => {
      await lockArchiveRow(tx, archiveId);
      await assertPeriodOpen(tx, new Date(String(b.entryDate)), await getBusinessTimeZone(tx));
      const sale = omit(b, ["id", "items", "invoiceNo", "createdAt", "updatedAt", "customer", "returns", "payments"]);
      await tx.sale.create({ data: { ...sale, ...WORKFLOW_RESET, id: newId } as Prisma.SaleUncheckedCreateInput });
      const items = Array.isArray(b.items) ? (b.items as Json[]) : [];
      if (items.length) {
        await tx.saleItem.createMany({
          data: items.map((i) => ({ ...omit(i, ["id", "saleId", "costAtSale"]), saleId: newId })) as Prisma.SaleItemCreateManyInput[],
        });
      }
      await writeRestored(tx, actor, "Sale", newId, archiveId, { oldInvoiceNo: oldNo });
    });
  } catch (e) {
    friendly(e, "This invoice");
  }

  const href = `/sales/${newId}`;
  if (!wasApproved) return { entity: "Sale", newId, href, message: "Invoice restored. It is waiting in Pending Approvals." };
  try {
    await approveEntry(actor, "SALE", newId, { note: oldNo ? `Restored from archive (was ${oldNo})` : "Restored from archive" });
    return { entity: "Sale", newId, href, message: "Invoice restored and approved again with a new invoice number. Its pieces left stock again." };
  } catch (e) {
    const why = e instanceof Error ? e.message : "approval failed";
    return { entity: "Sale", newId, href, message: `Invoice restored, but it could not be approved: ${why} It is waiting in Pending Approvals.` };
  }
}

async function restoreStockIn(actor: EntryActor, archiveId: string, b: Json): Promise<RestoreResult> {
  const newId = randomUUID();
  try {
    await prisma.$transaction(async (tx) => {
      await lockArchiveRow(tx, archiveId);
      await assertPeriodOpen(tx, new Date(String(b.entryDate)), await getBusinessTimeZone(tx));
      const doc = omit(b, ["id", "items", "expenses", "documentNo", "createdAt", "updatedAt", "supplier"]);
      await tx.stockIn.create({ data: { ...doc, ...WORKFLOW_RESET, id: newId } as Prisma.StockInUncheckedCreateInput });
      const items = Array.isArray(b.items) ? (b.items as Json[]) : [];
      if (items.length) {
        await tx.stockInItem.createMany({
          data: items.map((i) => ({ ...omit(i, ["id", "stockInId", "landedUnitCost"]), stockInId: newId })) as Prisma.StockInItemCreateManyInput[],
        });
      }
      // Its delivery costs come back with it and follow it on approval.
      const expenses = Array.isArray(b.expenses) ? (b.expenses as Json[]) : [];
      if (expenses.length) {
        await tx.expense.createMany({
          data: expenses.map((x) => ({ ...omit(x, ["id", "createdAt", "updatedAt"]), ...WORKFLOW_RESET, stockInId: newId })) as Prisma.ExpenseCreateManyInput[],
        });
      }
      await writeRestored(tx, actor, "StockIn", newId, archiveId, { oldDocumentNo: b.documentNo ?? null });
    });
  } catch (e) {
    friendly(e, "This stock in");
  }
  return { entity: "StockIn", newId, href: `/stock-in/${newId}`, message: "Stock in restored. Approve it from Pending Approvals to add the stock." };
}

async function restoreMoneyEntry(actor: EntryActor, archiveId: string, b: Json): Promise<RestoreResult> {
  const type = String(b.type) as "INVESTMENT" | "TRANSFER" | "WITHDRAWAL";
  const from = (b.from ?? null) as PaymentMethod | null;
  const to = (b.to ?? null) as PaymentMethod | null;
  const amount = new Prisma.Decimal(String(b.amount));
  const entryDate = new Date(String(b.date));
  const newId = randomUUID();
  await prisma.$transaction(
    async (tx) => {
      await lockArchiveRow(tx, archiveId);
      await assertPeriodOpen(tx, entryDate, await getBusinessTimeZone(tx));
      if (from) {
        const available = (await cashBalances(undefined, tx))[from].balance;
        if (amount.gt(available)) {
          throw new UserFacingError(`${PAYMENT_METHOD_LABEL[from]} has only ${available.gt(0) ? available.toFixed(2) : "0.00"} now, so this cannot be restored.`);
        }
      }
      await tx.moneyEntry.create({
        data: { id: newId, type, amount, fromMethod: from, toMethod: to, entryDate, note: (b.note as string | null) ?? null, createdById: actor.id },
      });
      await writeRestored(tx, actor, "MoneyEntry", newId, archiveId);
    },
    { isolationLevel: "Serializable" }
  );
  return { entity: "MoneyEntry", newId, href: "/money", message: "Entry restored. The balances count it again." };
}
