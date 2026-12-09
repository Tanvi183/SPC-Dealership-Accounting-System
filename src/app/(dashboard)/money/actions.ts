"use server";

import { revalidatePath } from "next/cache";
import { handleActionError, requirePermission } from "@/lib/auth-guards";
import { getRequestIp } from "@/lib/audit";
import type { EntryActor } from "@/lib/entries/types";
import { addInvestment, addTransfer, addWithdrawal, deleteMoneyEntry } from "@/lib/money-book";

export interface MoneyActionResult {
  ok: boolean;
  error?: string;
  code?: "FORBIDDEN";
}

async function actor(): Promise<EntryActor> {
  const session = await requirePermission("partners:manage");
  return { id: session.user.id, role: session.user.role, ip: await getRequestIp() };
}

export async function addInvestmentAction(input: unknown): Promise<MoneyActionResult> {
  try {
    await addInvestment(await actor(), input);
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Could not add the investment.");
  }
}

export async function addWithdrawalAction(input: unknown): Promise<MoneyActionResult> {
  try {
    await addWithdrawal(await actor(), input);
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Could not deduct the money.");
  }
}

export async function addTransferAction(input: unknown): Promise<MoneyActionResult> {
  try {
    await addTransfer(await actor(), input);
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Could not move the money.");
  }
}

export async function deleteMoneyEntryAction(id: string): Promise<MoneyActionResult> {
  try {
    await deleteMoneyEntry(await actor(), id);
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Could not delete the entry.");
  }
}
