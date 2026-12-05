import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { DEFAULT_BUSINESS_TIME_ZONE, isValidTimeZone } from "@/lib/business-time";

type SettingDb = Pick<Prisma.TransactionClient, "setting">;

/**
 * The business time zone from settings (default Asia/Dhaka). Pass the transaction client when
 * calling inside a transaction. It is deliberately not editable from the UI: changing it after
 * go-live would move existing entries between days and months, including closed months.
 */
export async function getBusinessTimeZone(db: SettingDb = prisma): Promise<string> {
  try {
    const setting = await db.setting.findUnique({
      where: { id: "default" },
      select: { timezone: true },
    });
    const tz = setting?.timezone?.trim();
    return tz && isValidTimeZone(tz) ? tz : DEFAULT_BUSINESS_TIME_ZONE;
  } catch {
    return DEFAULT_BUSINESS_TIME_ZONE;
  }
}

/** Invoice prefix from settings (default "SPC"). */
export async function getInvoicePrefix(db: SettingDb = prisma): Promise<string> {
  const setting = await db.setting.findUnique({
    where: { id: "default" },
    select: { invoicePrefix: true },
  });
  return setting?.invoicePrefix?.trim() || "SPC";
}

/** Display currency from settings ("BDT" or "USD"). */
export async function getCurrency(db: SettingDb = prisma): Promise<"BDT" | "USD"> {
  try {
    const setting = await db.setting.findUnique({ where: { id: "default" }, select: { currency: true } });
    return setting?.currency === "USD" ? "USD" : "BDT";
  } catch {
    return "BDT";
  }
}

/** The business name from settings, for headers, the sign-in page and the browser tab. */
export async function getBusinessName(db: SettingDb = prisma): Promise<string> {
  try {
    const setting = await db.setting.findUnique({ where: { id: "default" }, select: { businessName: true } });
    return setting?.businessName?.trim() || "SPC Dealership";
  } catch {
    return "SPC Dealership";
  }
}
