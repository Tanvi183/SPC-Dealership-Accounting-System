import type { Tx } from "@/lib/entries/types";
import { toBusinessYear } from "@/lib/business-time";

/**
 * Gap-free, duplicate-free document numbers (invoices, return notes...).
 *
 * Rules (decided here once, for every module):
 *  - A number is assigned only when the document is APPROVED, inside the approval transaction.
 *    Pending and rejected sales have no invoice number, so rejections never leave gaps.
 *  - The counter row is incremented with one atomic INSERT ... ON CONFLICT DO UPDATE, which holds
 *    a row lock until the transaction ends: two simultaneous approvals get consecutive numbers,
 *    and if an approval rolls back its number is released (no gap).
 *  - Numbering restarts each business year: SPC-2026-000001, SPC-2026-000002, ... SPC-2027-000001.
 *  - A cancelled invoice keeps its number (shown as CANCELLED). Numbers are never reused.
 */

export type DocumentKind = "INVOICE" | "SALE_RETURN" | "STOCK_IN" | "STOCK_ADJUSTMENT";

export interface DocumentNumber {
  /** Formatted number to print, e.g. "SPC-2026-000123". */
  number: string;
  year: number;
  sequence: number;
}

export function formatDocumentNumber(prefix: string, year: number, sequence: number): string {
  return `${prefix}-${year}-${String(sequence).padStart(6, "0")}`;
}

export async function nextDocumentNumber(
  tx: Pick<Tx, "$queryRaw">,
  kind: DocumentKind,
  options: { date: Date; timeZone: string; prefix: string }
): Promise<DocumentNumber> {
  const year = toBusinessYear(options.date, options.timeZone);
  const key = `${kind}:${year}`;

  const rows = await tx.$queryRaw<Array<{ last_number: number }>>`
    INSERT INTO "document_sequences" ("key", "last_number", "updated_at")
    VALUES (${key}, 1, now())
    ON CONFLICT ("key") DO UPDATE
      SET "last_number" = "document_sequences"."last_number" + 1,
          "updated_at" = now()
    RETURNING "last_number"`;

  const sequence = Number(rows[0]?.last_number);
  if (!Number.isInteger(sequence) || sequence < 1) {
    throw new Error(`Failed to allocate a ${kind} number for ${year}`);
  }

  return { number: formatDocumentNumber(options.prefix, year, sequence), year, sequence };
}
