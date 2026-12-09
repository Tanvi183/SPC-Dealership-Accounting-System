import { z } from "zod";
import type { PaymentMethod } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { assertPermission } from "@/lib/permissions";
import { UserFacingError } from "@/lib/errors";
import { assertPeriodOpen } from "@/lib/period-lock";
import { getBusinessTimeZone } from "@/lib/settings";
import { cashBalances } from "@/lib/finance";
import { parseInput } from "@/lib/entries/access";
import type { EntryActor } from "@/lib/entries/types";
import { PAYMENT_METHOD_LABEL, entryDateSchema, moneyAmountSchema, optionalText, paymentMethodSchema } from "@/lib/entries/lines";
import { entryDateFromKey } from "@/lib/modules/common";

/**
 * Money book: new investment into the business, and moving money between cash, bank and mobile
 * banking (e.g. depositing the day's cash into the bank). Admin only; takes effect at once.
 */

const positiveAmount = moneyAmountSchema.refine((d) => d.gt(0), "Amount must be greater than zero");

export const investmentSchema = z.object({
  date: entryDateSchema,
  amount: positiveAmount,
  toMethod: paymentMethodSchema,
  note: optionalText(500),
});

export const transferSchema = z
  .object({
    date: entryDateSchema,
    amount: positiveAmount,
    fromMethod: paymentMethodSchema,
    toMethod: paymentMethodSchema,
    note: optionalText(500),
  })
  .refine((v) => v.fromMethod !== v.toMethod, { message: "Choose two different places", path: ["toMethod"] });

const PERMISSION = "partners:manage" as const;

export async function addInvestment(actor: EntryActor, input: unknown): Promise<string> {
  assertPermission(actor.role, PERMISSION);
  const data = parseInput(investmentSchema, input);
  const entryDate = await entryDateFromKey(data.date);
  return prisma.$transaction(async (tx) => {
    await assertPeriodOpen(tx, entryDate, await getBusinessTimeZone(tx));
    const row = await tx.moneyEntry.create({
      data: { type: "INVESTMENT", amount: data.amount, toMethod: data.toMethod, entryDate, note: data.note ?? null, createdById: actor.id },
    });
    await tx.auditLog.create({
      data: {
        userId: actor.id,
        action: "INVESTMENT_ADDED",
        entity: "MoneyEntry",
        entityId: row.id,
        after: { amount: data.amount.toString(), to: data.toMethod, date: data.date, note: data.note ?? null },
        ip: actor.ip ?? null,
      },
    });
    return row.id;
  });
}

export async function addTransfer(actor: EntryActor, input: unknown): Promise<string> {
  assertPermission(actor.role, PERMISSION);
  const data = parseInput(transferSchema, input);
  const entryDate = await entryDateFromKey(data.date);
  return prisma.$transaction(
    async (tx) => {
      await assertPeriodOpen(tx, entryDate, await getBusinessTimeZone(tx));
      const balances = await cashBalances(undefined, tx);
      const available = balances[data.fromMethod].balance;
      if (data.amount.gt(available)) {
        throw new UserFacingError(
          `${PAYMENT_METHOD_LABEL[data.fromMethod]} has only ${available.gt(0) ? available.toFixed(2) : "0.00"}. You can't move ${data.amount.toFixed(2)}.`
        );
      }
      const row = await tx.moneyEntry.create({
        data: {
          type: "TRANSFER",
          amount: data.amount,
          fromMethod: data.fromMethod,
          toMethod: data.toMethod,
          entryDate,
          note: data.note ?? null,
          createdById: actor.id,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: actor.id,
          action: "MONEY_TRANSFERRED",
          entity: "MoneyEntry",
          entityId: row.id,
          after: { amount: data.amount.toString(), from: data.fromMethod, to: data.toMethod, date: data.date, note: data.note ?? null },
          ip: actor.ip ?? null,
        },
      });
      return row.id;
    },
    { isolationLevel: "Serializable" }
  );
}

/** Removes a mistaken investment or transfer. Refused in a closed month. */
export async function deleteMoneyEntry(actor: EntryActor, id: string): Promise<void> {
  assertPermission(actor.role, PERMISSION);
  await prisma.$transaction(async (tx) => {
    const row = await tx.moneyEntry.findUnique({ where: { id } });
    if (!row) throw new UserFacingError("This entry no longer exists.");
    await assertPeriodOpen(tx, row.entryDate, await getBusinessTimeZone(tx));
    await tx.moneyEntry.delete({ where: { id } });
    await tx.auditLog.create({
      data: {
        userId: actor.id,
        action: "MONEY_ENTRY_DELETED",
        entity: "MoneyEntry",
        entityId: id,
        before: {
          type: row.type,
          amount: row.amount.toString(),
          from: row.fromMethod,
          to: row.toMethod,
          date: row.entryDate.toISOString(),
          note: row.note,
        },
        ip: actor.ip ?? null,
      },
    });
  });
}

export function moneyEntryLabel(e: { type: "INVESTMENT" | "TRANSFER"; fromMethod: PaymentMethod | null; toMethod: PaymentMethod }): string {
  return e.type === "INVESTMENT"
    ? `Investment into ${PAYMENT_METHOD_LABEL[e.toMethod]}`
    : `${PAYMENT_METHOD_LABEL[e.fromMethod!]} → ${PAYMENT_METHOD_LABEL[e.toMethod]}`;
}
