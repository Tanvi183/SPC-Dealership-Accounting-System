import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { UserFacingError } from "@/lib/errors";
import { ZERO, dec, sum } from "@/lib/money";
import { parseInput } from "@/lib/entries/access";
import type { EntryActor } from "@/lib/entries/types";
import { entryDateSchema, moneyAmountSchema, optionalMoneySchema, optionalText, paymentMethodSchema } from "@/lib/entries/lines";
import { hasPermission } from "@/lib/permissions";
import { entryDateFromKey, saveEntry } from "./common";
import { assertPaymentFits } from "@/lib/balances";
import { RECEIPT_PATH } from "@/lib/receipts";

const positiveAmount = moneyAmountSchema.refine((d) => d.gt(0), "Amount must be greater than zero");

// ---------------------------------------------------------------------------------------------
// Expenses (System Design 4.8)
// ---------------------------------------------------------------------------------------------

export const expenseSchema = z.object({
  date: entryDateSchema,
  categoryId: z.string().trim().min(1, "Choose a category"),
  amount: positiveAmount,
  method: paymentMethodSchema.default("CASH"),
  paidBy: optionalText(80),
  payee: optionalText(120),
  note: optionalText(500),
  receiptUrl: z
    .string()
    .trim()
    .max(500)
    .refine((v) => v === "" || /^https:\/\//i.test(v) || RECEIPT_PATH.test(v), "Receipt link must start with https://")
    .optional()
    .transform((v) => v || undefined),
});

export async function saveExpense(actor: EntryActor, input: unknown, existingId?: string) {
  const data = parseInput(expenseSchema, input);
  const entryDate = await entryDateFromKey(data.date);
  return saveEntry(actor, "EXPENSE", entryDate, existingId, async (ctx, id) => {
    const category = await ctx.tx.expenseCategory.findFirst({ where: { id: data.categoryId, deletedAt: null } });
    if (!category) throw new UserFacingError("The selected expense category is archived or does not exist.");
    const fields = {
      categoryId: category.id,
      amount: data.amount,
      method: data.method,
      paidBy: data.paidBy ?? null,
      payee: data.payee ?? null,
      note: data.note ?? null,
      receiptUrl: data.receiptUrl ?? null,
      entryDate,
    };
    if (id) {
      await ctx.tx.expense.update({ where: { id }, data: fields });
      return { id, summary: { amount: data.amount.toString(), category: category.name } };
    }
    const row = await ctx.tx.expense.create({
      data: { ...fields, status: "PENDING", createdById: actor.id },
      select: { id: true },
    });
    return { id: row.id, summary: {} };
  });
}

/** Adds a category (or restores an archived one with that name); returns its id. */
export async function createExpenseCategory(actor: { id: string; ip?: string | null }, name: string): Promise<string> {
  const trimmed = name.trim();
  if (trimmed.length < 2 || trimmed.length > 60) throw new UserFacingError("Category name must be 2-60 characters.");
  const existing = await prisma.expenseCategory.findFirst({ where: { name: { equals: trimmed, mode: "insensitive" } } });
  if (existing) {
    if (!existing.deletedAt) throw new UserFacingError(`Category "${existing.name}" already exists.`);
    await prisma.expenseCategory.update({ where: { id: existing.id }, data: { isActive: true, deletedAt: null } });
    return existing.id;
  }
  return prisma.$transaction(async (tx) => {
    const row = await tx.expenseCategory.create({ data: { name: trimmed } });
    await tx.auditLog.create({
      data: {
        userId: actor.id,
        action: "EXPENSE_CATEGORY_CREATED",
        entity: "ExpenseCategory",
        entityId: row.id,
        after: { name: trimmed },
        ip: actor.ip ?? null,
      },
    });
    return row.id;
  });
}

export async function archiveExpenseCategory(actor: { id: string; ip?: string | null }, id: string) {
  const pending = await prisma.expense.count({ where: { categoryId: id, status: "PENDING" } });
  if (pending > 0) throw new UserFacingError("This category has pending expenses. Approve or reject them first.");
  await prisma.$transaction(async (tx) => {
    const row = await tx.expenseCategory.update({ where: { id }, data: { isActive: false, deletedAt: new Date() } });
    await tx.auditLog.create({
      data: {
        userId: actor.id,
        action: "EXPENSE_CATEGORY_ARCHIVED",
        entity: "ExpenseCategory",
        entityId: id,
        after: { name: row.name },
        ip: actor.ip ?? null,
      },
    });
  });
}

// ---------------------------------------------------------------------------------------------
// Payments (System Design 4.5): due collection from customers, payments to suppliers
// ---------------------------------------------------------------------------------------------

export const paymentSchema = z.object({
  date: entryDateSchema,
  type: z.enum(["CUSTOMER_IN", "SUPPLIER_OUT"]),
  partyId: z.string().trim().min(1, "Choose who paid or was paid"),
  saleId: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || undefined),
  // Cash actually received or paid. May be 0 when the whole entry is a discount.
  amount: moneyAmountSchema,
  // Settlement discount forgiven on a customer payment (Admin only; checked in savePayment).
  discount: optionalMoneySchema,
  discountReason: optionalText(200),
  method: paymentMethodSchema.default("CASH"),
  reference: optionalText(80),
  note: optionalText(500),
}).superRefine((v, ctx) => {
  if (v.discount.gt(0)) {
    if (v.type !== "CUSTOMER_IN") ctx.addIssue({ code: "custom", path: ["discount"], message: "A discount can only be given to a customer." });
    if (!v.discountReason || v.discountReason.length < 3) {
      ctx.addIssue({ code: "custom", path: ["discountReason"], message: "Give a reason for the discount (at least 3 characters)." });
    }
  }
  if (v.amount.lte(0) && v.discount.lte(0)) ctx.addIssue({ code: "custom", path: ["amount"], message: "Amount must be greater than zero" });
});

export async function savePayment(actor: EntryActor, input: unknown, existingId?: string) {
  const data = parseInput(paymentSchema, input);
  if (data.discount.gt(0) && !hasPermission(actor.role, "payments:give_discount")) {
    throw new UserFacingError("Only the Admin can give a discount on a payment.");
  }
  const entryDate = await entryDateFromKey(data.date);
  return saveEntry(actor, "PAYMENT", entryDate, existingId, async (ctx, id) => {
    let customerId: string | null = null;
    let supplierId: string | null = null;
    let saleId: string | null = null;
    if (data.type === "CUSTOMER_IN") {
      const c = await ctx.tx.customer.findFirst({ where: { id: data.partyId, deletedAt: null } });
      if (!c) throw new UserFacingError("The selected customer is archived or does not exist.");
      customerId = c.id;
      if (data.saleId) {
        const sale = await ctx.tx.sale.findUnique({ where: { id: data.saleId } });
        if (!sale || sale.customerId !== c.id || sale.status !== "APPROVED") {
          throw new UserFacingError("The invoice must be an approved sale of this customer.");
        }
        saleId = sale.id;
      }
    } else {
      if (data.saleId) throw new UserFacingError("Supplier payments are not linked to an invoice.");
      const s = await ctx.tx.supplier.findFirst({ where: { id: data.partyId, deletedAt: null } });
      if (!s) throw new UserFacingError("The selected supplier is archived or does not exist.");
      supplierId = s.id;
    }
    const problem = await assertPaymentFits(ctx.tx, { id, type: data.type, customerId, supplierId, saleId, amount: data.amount, discount: data.discount });
    if (problem) throw new UserFacingError(problem);
    const fields = {
      type: data.type,
      customerId,
      supplierId,
      saleId,
      amount: data.amount,
      discount: data.discount,
      discountReason: data.discount.gt(0) ? (data.discountReason ?? null) : null,
      method: data.method,
      reference: data.reference ?? null,
      note: data.note ?? null,
      entryDate,
    };
    if (id) {
      await ctx.tx.payment.update({ where: { id }, data: fields });
      return { id, summary: { amount: data.amount.toString(), discount: data.discount.toString() } };
    }
    const row = await ctx.tx.payment.create({
      data: { ...fields, status: "PENDING", createdById: actor.id },
      select: { id: true },
    });
    return { id: row.id, summary: {} };
  });
}

// ---------------------------------------------------------------------------------------------
// Partners (System Design 4.9)
// ---------------------------------------------------------------------------------------------

export const partnerSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(120),
  userId: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || undefined),
  sharePercent: z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .refine((v) => /^\d{1,3}(\.\d{1,2})?$/.test(v), "Share % must be a number with at most 2 decimals")
    .transform((v) => dec(v))
    .refine((d) => d.gte(0) && d.lte(100), "Share % must be between 0 and 100"),
  openingCapital: z
    .union([z.string(), z.number(), z.undefined()])
    .transform((v) => (v === undefined || String(v).trim() === "" ? "0" : String(v)))
    .pipe(moneyAmountSchema),
});

export async function savePartner(actor: { id: string; ip?: string | null }, input: unknown, id?: string) {
  const data = parseInput(partnerSchema, input);
  const others = await prisma.partner.findMany({
    where: { deletedAt: null, ...(id ? { id: { not: id } } : {}) },
    select: { sharePercent: true },
  });
  const totalShare = sum(others.map((o) => o.sharePercent)).plus(data.sharePercent);
  if (totalShare.gt(100)) {
    throw new UserFacingError(`Shares would add up to ${totalShare.toString()}%. The total cannot be more than 100%.`);
  }
  if (data.userId) {
    const user = await prisma.user.findFirst({ where: { id: data.userId, deletedAt: null, role: "SHAREHOLDER" } });
    if (!user) throw new UserFacingError("The linked login must be an active Shareholder account.");
    const taken = await prisma.partner.findFirst({ where: { userId: data.userId, ...(id ? { id: { not: id } } : {}) } });
    if (taken) throw new UserFacingError("That Shareholder login is already linked to another partner.");
  }
  const fields = {
    name: data.name,
    userId: data.userId ?? null,
    sharePercent: data.sharePercent,
    openingCapital: data.openingCapital,
  };
  await prisma.$transaction(async (tx) => {
    const before = id ? await tx.partner.findUnique({ where: { id } }) : null;
    if (id && !before) throw new UserFacingError("Partner not found.");
    const row = id
      ? await tx.partner.update({ where: { id }, data: fields })
      : await tx.partner.create({ data: fields });
    await tx.auditLog.create({
      data: {
        userId: actor.id,
        action: id ? "PARTNER_UPDATED" : "PARTNER_CREATED",
        entity: "Partner",
        entityId: row.id,
        before: before
          ? { name: before.name, sharePercent: before.sharePercent.toString(), openingCapital: before.openingCapital.toString() }
          : undefined,
        after: { ...fields, sharePercent: fields.sharePercent.toString(), openingCapital: fields.openingCapital.toString() },
        ip: actor.ip ?? null,
      },
    });
  });
}

/**
 * Archives a partner who has left: their share stops counting towards the 100% and they drop out
 * of new transactions and profit-share statements. History stays. The login link is released.
 */
export async function archivePartner(actor: { id: string; ip?: string | null }, id: string) {
  await prisma.$transaction(async (tx) => {
    const partner = await tx.partner.findFirst({ where: { id, deletedAt: null } });
    if (!partner) throw new UserFacingError("Partner not found or already archived.");
    const pending = await tx.partnerTransaction.count({ where: { partnerId: id, status: "PENDING" } });
    if (pending > 0) {
      throw new UserFacingError(`This partner has ${pending} pending transaction(s). Approve, reject or cancel them first.`);
    }
    await tx.partner.update({ where: { id }, data: { deletedAt: new Date(), isActive: false, userId: null } });
    await tx.auditLog.create({
      data: {
        userId: actor.id,
        action: "PARTNER_ARCHIVED",
        entity: "Partner",
        entityId: id,
        before: { name: partner.name, sharePercent: partner.sharePercent.toString(), userId: partner.userId },
        ip: actor.ip ?? null,
      },
    });
  });
}

export const partnerTransactionSchema = z.object({
  date: entryDateSchema,
  partnerId: z.string().trim().min(1, "Choose a partner"),
  type: z.enum(["CAPITAL_IN", "WITHDRAWAL", "DIVIDEND"]),
  amount: positiveAmount,
  method: paymentMethodSchema.default("CASH"),
  note: optionalText(500),
});

export const PARTNER_TX_LABEL = { CAPITAL_IN: "Capital in", WITHDRAWAL: "Withdrawal", DIVIDEND: "Dividend" } as const;

export async function savePartnerTransaction(actor: EntryActor, input: unknown, existingId?: string) {
  const data = parseInput(partnerTransactionSchema, input);
  const entryDate = await entryDateFromKey(data.date);
  return saveEntry(actor, "PARTNER_TRANSACTION", entryDate, existingId, async (ctx, id) => {
    const partner = await ctx.tx.partner.findFirst({ where: { id: data.partnerId, deletedAt: null } });
    if (!partner) throw new UserFacingError("The selected partner is archived or does not exist.");
    const fields = {
      partnerId: partner.id,
      type: data.type,
      amount: data.amount,
      method: data.method,
      note: data.note ?? null,
      entryDate,
    };
    if (id) {
      await ctx.tx.partnerTransaction.update({ where: { id }, data: fields });
      return { id, summary: { amount: data.amount.toString() } };
    }
    const row = await ctx.tx.partnerTransaction.create({
      data: { ...fields, status: "PENDING", createdById: actor.id },
      select: { id: true },
    });
    return { id: row.id, summary: {} };
  });
}

export { ZERO };
