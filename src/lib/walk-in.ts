import { Prisma } from "@prisma/client";
import type { Tx } from "@/lib/entries/types";
import { RETAIL_SALES } from "@/lib/features";

/** Shown and printed for a retail sale saved without a buyer name (no "walk-in" while retail is off). */
export const UNNAMED_BUYER = RETAIL_SALES ? "Walk-in customer" : "Customer";

/** Name of the built-in customer that takes every retail (walk-in) sale. */
export const WALK_IN_NAME = "Retail / walk-in";

/** Prisma filter for real customer accounts (hides the built-in walk-in customer). */
export const accountCustomers = { isWalkIn: false } as const;

/**
 * The walk-in customer, created on first use. A partial unique index allows only one, so two
 * first retail sales at the same moment cannot create two: the loser re-reads the winner's row.
 */
export async function walkInCustomer(tx: Tx, createdById: string): Promise<{ id: string }> {
  const found = await tx.customer.findFirst({ where: { isWalkIn: true }, select: { id: true, deletedAt: true, isActive: true } });
  if (found) {
    // It must always be usable: undo an accidental archive.
    if (found.deletedAt || !found.isActive) {
      await tx.customer.update({ where: { id: found.id }, data: { deletedAt: null, isActive: true } });
    }
    return { id: found.id };
  }
  try {
    return await tx.customer.create({
      data: {
        name: WALK_IN_NAME,
        isWalkIn: true,
        approvalStatus: "APPROVED",
        note: "Built in: every retail sale is booked here. The buyer's name is kept on each sale.",
        createdById,
      },
      select: { id: true },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return tx.customer.findFirstOrThrow({ where: { isWalkIn: true }, select: { id: true } });
    }
    throw error;
  }
}

/** Who a sale is shown as: the retail buyer's name, or the customer account. */
export function buyerLabel(sale: { buyerName?: string | null; customer: { name: string; isWalkIn?: boolean } }): string {
  if (sale.customer.isWalkIn) return sale.buyerName ? sale.buyerName : UNNAMED_BUYER;
  return sale.customer.name;
}
