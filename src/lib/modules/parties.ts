import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { UserFacingError } from "@/lib/errors";
import { optionalMoneySchema, optionalText } from "@/lib/entries/lines";
import { parseInput } from "@/lib/entries/access";
import { customerBalances, supplierBalances } from "@/lib/finance";
import { formatCurrency } from "@/lib/format";
import { getCurrency } from "@/lib/settings";

/**
 * Suppliers and customers (master data, not approval entries). Admin creates, edits and archives
 * both; a Manager may add a customer while making a sale (System Design 7). Never hard-deleted.
 */

export type PartyKind = "supplier" | "customer";

export const partySchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(120, "Name is too long"),
  phone: z
    .string()
    .trim()
    .max(30, "Phone is too long")
    .refine((v) => v === "" || /^[0-9+\-\s()]{5,30}$/.test(v), "Enter a valid phone number")
    .optional()
    .transform((v) => v || undefined),
  address: optionalText(300),
  note: optionalText(500),
  openingBalance: optionalMoneySchema,
  // Company only: the opening balance is an advance paid to the company (stored as negative).
  openingAdvance: z.preprocess((v) => v === true || v === "true", z.boolean()).optional(),
  // Company account details (suppliers only; ignored for customers).
  contactPerson: optionalText(120),
  email: z
    .string()
    .trim()
    .max(120)
    .refine((v) => v === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Enter a valid email")
    .optional()
    .transform((v) => v || undefined),
  dealerCode: optionalText(60),
  creditLimit: optionalMoneySchema,
  paymentTermsDays: z.preprocess(
    (v) => (v === null || v === undefined || String(v).trim() === "" ? 0 : v),
    z.coerce.number().int("Payment terms must be whole days").min(0).max(365, "Payment terms can be at most 365 days")
  ),
});

export function supplierExtras(data: z.output<typeof partySchema>) {
  if (data.creditLimit.isNegative()) throw new UserFacingError("Credit limit cannot be negative.");
  return {
    contactPerson: data.contactPerson ?? null,
    email: data.email ?? null,
    dealerCode: data.dealerCode ?? null,
    creditLimit: data.creditLimit,
    paymentTermsDays: data.paymentTermsDays,
    // Positive = you owe the company; negative = advance paid to the company.
    openingBalance: data.openingAdvance ? data.openingBalance.abs().negated() : data.openingBalance,
  };
}

export type PartyInput = z.input<typeof partySchema>;

const ENTITY = { supplier: "Supplier", customer: "Customer" } as const;

function delegate(kind: PartyKind) {
  return kind === "supplier" ? prisma.supplier : prisma.customer;
}

async function assertUniqueName(kind: PartyKind, name: string, phone: string | undefined, exceptId?: string) {
  // Same name AND phone is almost certainly the same party entered twice.
  const where = {
    name: { equals: name, mode: "insensitive" as const },
    phone: phone ?? null,
    deletedAt: null,
    ...(exceptId ? { id: { not: exceptId } } : {}),
  };
  const dup =
    kind === "supplier" ? await prisma.supplier.findFirst({ where }) : await prisma.customer.findFirst({ where });
  if (dup) throw new UserFacingError(`A ${kind} named "${name}" with this phone already exists.`);
}

export async function createParty(
  kind: PartyKind,
  actor: { id: string; ip?: string | null },
  input: unknown,
  options: { allowOpeningBalance: boolean; pendingApproval?: boolean }
): Promise<{ id: string; name: string }> {
  const data = parseInput(partySchema, input);
  if (!options.allowOpeningBalance && !data.openingBalance.isZero()) {
    throw new UserFacingError("Only the Admin can set an opening balance.");
  }
  await assertUniqueName(kind, data.name, data.phone);
  return prisma.$transaction(async (tx) => {
    const fields = {
      name: data.name,
      phone: data.phone ?? null,
      address: data.address ?? null,
      note: data.note ?? null,
      openingBalance: data.openingBalance,
      createdById: actor.id,
    };
    const row =
      kind === "supplier"
        ? await tx.supplier.create({ data: { ...fields, ...supplierExtras(data) }, select: { id: true, name: true } })
        : await tx.customer.create({
            data: { ...fields, approvalStatus: options.pendingApproval ? "PENDING" : "APPROVED" },
            select: { id: true, name: true },
          });
    await tx.auditLog.create({
      data: {
        userId: actor.id,
        action: `${ENTITY[kind].toUpperCase()}_CREATED`,
        entity: ENTITY[kind],
        entityId: row.id,
        after: { ...fields, openingBalance: data.openingBalance.toString() },
        ip: actor.ip ?? null,
      },
    });
    return row;
  });
}

export async function updateParty(kind: PartyKind, actor: { id: string; ip?: string | null }, id: string, input: unknown) {
  const data = parseInput(partySchema, input);
  const existing =
    kind === "supplier"
      ? await prisma.supplier.findFirst({ where: { id, deletedAt: null } })
      : await prisma.customer.findFirst({ where: { id, deletedAt: null } });
  if (!existing) throw new UserFacingError(`${ENTITY[kind]} not found or archived.`);
  await assertUniqueName(kind, data.name, data.phone, id);

  const fields = {
    name: data.name,
    phone: data.phone ?? null,
    address: data.address ?? null,
    note: data.note ?? null,
    openingBalance: data.openingBalance,
  };
  await prisma.$transaction(async (tx) => {
    if (kind === "supplier") await tx.supplier.update({ where: { id }, data: { ...fields, ...supplierExtras(data) } });
    else await tx.customer.update({ where: { id }, data: fields });
    await tx.auditLog.create({
      data: {
        userId: actor.id,
        action: `${ENTITY[kind].toUpperCase()}_UPDATED`,
        entity: ENTITY[kind],
        entityId: id,
        before: {
          name: existing.name,
          phone: existing.phone,
          address: existing.address,
          note: existing.note,
          openingBalance: existing.openingBalance.toString(),
        },
        after: { ...fields, openingBalance: data.openingBalance.toString() },
        ip: actor.ip ?? null,
      },
    });
  });
}

/** Archive hides the party from new entries; history and balances stay. Restore undoes it. */
export async function setPartyArchived(
  kind: PartyKind,
  actor: { id: string; ip?: string | null },
  id: string,
  archived: boolean
) {
  const model = delegate(kind) as typeof prisma.supplier;
  const existing = await model.findUnique({ where: { id } });
  if (!existing) throw new UserFacingError(`${ENTITY[kind]} not found.`);
  if (archived === Boolean(existing.deletedAt)) return;

  if (archived) {
    // Pending entries would be stuck (approval refuses archived parties): clear them first.
    const pending =
      kind === "supplier"
        ? await prisma.stockIn.count({ where: { supplierId: id, status: "PENDING" } }) +
          (await prisma.payment.count({ where: { supplierId: id, status: "PENDING" } }))
        : await prisma.sale.count({ where: { customerId: id, status: "PENDING" } }) +
          (await prisma.payment.count({ where: { customerId: id, status: "PENDING" } })) +
          (await prisma.saleReturn.count({ where: { customerId: id, status: "PENDING" } }));
    if (pending > 0) {
      throw new UserFacingError(`This ${kind} has ${pending} pending entr${pending === 1 ? "y" : "ies"}. Approve or reject them first.`);
    }
    // An archived party disappears from the payment form, so money still outstanding could
    // never be settled while it kept counting in the dues / payable totals.
    const balance =
      kind === "supplier"
        ? (await supplierBalances([id])).get(id)?.payable
        : (await customerBalances([id])).get(id)?.due;
    if (balance && !balance.isZero()) {
      const amount = formatCurrency(balance.abs(), await getCurrency());
      throw new UserFacingError(
        kind === "supplier"
          ? balance.gt(0)
            ? `You still owe this supplier ${amount}. Settle it before archiving.`
            : `This supplier still holds an advance of ${amount}. Settle it before archiving.`
          : balance.gt(0)
            ? `This customer still owes ${amount}. Collect or settle it before archiving.`
            : `This customer has ${amount} in credit. Settle it before archiving.`
      );
    }
  }

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    const data = archived ? { isActive: false, deletedAt: now } : { isActive: true, deletedAt: null };
    if (kind === "supplier") await tx.supplier.update({ where: { id }, data });
    else await tx.customer.update({ where: { id }, data });
    await tx.auditLog.create({
      data: {
        userId: actor.id,
        action: `${ENTITY[kind].toUpperCase()}_${archived ? "ARCHIVED" : "RESTORED"}`,
        entity: ENTITY[kind],
        entityId: id,
        before: { name: existing.name, archived: !archived },
        after: { name: existing.name, archived },
        ip: actor.ip ?? null,
      },
    });
  });
}
