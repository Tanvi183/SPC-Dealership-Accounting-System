-- A company opening balance may be an advance paid to the company (negative = advance).
ALTER TABLE "suppliers" DROP CONSTRAINT IF EXISTS "suppliers_opening_balance_nonneg";
