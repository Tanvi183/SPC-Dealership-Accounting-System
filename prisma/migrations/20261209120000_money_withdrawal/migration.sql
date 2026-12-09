-- Money book: money taken out of the business (deduction).
ALTER TYPE "MoneyEntryType" ADD VALUE IF NOT EXISTS 'WITHDRAWAL';

ALTER TABLE "money_entries" ALTER COLUMN "to_method" DROP NOT NULL;

-- Compare as text: a new enum value cannot be used as a literal in the transaction that adds it.
ALTER TABLE "money_entries" DROP CONSTRAINT "money_entries_transfer_shape";
ALTER TABLE "money_entries" ADD CONSTRAINT "money_entries_shape" CHECK (
  ("type"::text = 'INVESTMENT' AND "from_method" IS NULL AND "to_method" IS NOT NULL) OR
  ("type"::text = 'TRANSFER' AND "from_method" IS NOT NULL AND "to_method" IS NOT NULL AND "from_method" <> "to_method") OR
  ("type"::text = 'WITHDRAWAL' AND "from_method" IS NOT NULL AND "to_method" IS NULL)
);
