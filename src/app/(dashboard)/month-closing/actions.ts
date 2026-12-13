"use server";

import { revalidatePath } from "next/cache";
import { handleActionError, requirePermission } from "@/lib/auth-guards";
import { getRequestIp } from "@/lib/audit";
import "@/lib/entries/handlers";
import { lockPeriod, reopenPeriod } from "@/lib/period-lock";
import { businessMonthRange, isValidMonthKey } from "@/lib/business-time";
import { getBusinessTimeZone } from "@/lib/settings";
import { cashBalances, profitAndLoss, stockValues } from "@/lib/finance";
import { sum } from "@/lib/money";
import { UserFacingError } from "@/lib/errors";

export async function closeMonthAction(month: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const session = await requirePermission("period:lock");
    if (!isValidMonthKey(month)) throw new UserFacingError("Choose a valid month.");
    const range = businessMonthRange(month, await getBusinessTimeZone());
    // Closing figures, kept with the lock so the month's results stay on record.
    const [pl, values, cash] = await Promise.all([profitAndLoss(range), stockValues(), cashBalances(range)]);
    const snapshot = {
      sales: pl.sales.toString(),
      returns: pl.returnsValue.toString(),
      costOfGoodsSold: pl.costOfGoodsSold.toString(),
      grossProfit: pl.grossProfit.toString(),
      adjustments: pl.adjustments.toString(),
      expenses: pl.expenses.toString(),
      settlementDiscounts: pl.settlementDiscounts.toString(),
      discountsReceived: pl.discountsReceived.toString(),
      netProfit: pl.netProfit.toString(),
      invoiceCount: pl.invoiceCount,
      stockValueAtClose: sum(values.filter((v) => v.bucket === "SELLABLE").map((v) => v.value)).toString(),
      damagedValueAtClose: sum(values.filter((v) => v.bucket === "DAMAGED").map((v) => v.value)).toString(),
      cashNet: Object.fromEntries(Object.entries(cash).map(([k, v]) => [k, v.balance.toString()])),
    };
    await lockPeriod({ id: session.user.id, role: session.user.role, ip: await getRequestIp() }, month, { snapshot });
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Could not close the month.");
  }
}

export async function reopenMonthAction(month: string, reason: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const session = await requirePermission("period:lock");
    await reopenPeriod({ id: session.user.id, role: session.user.role, ip: await getRequestIp() }, month, reason);
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Could not reopen the month.");
  }
}
