-- Retail (walk-in) sales: one built-in customer row takes every walk-in sale, so stock, reports and
-- balances work unchanged. The buyer's own name/phone/address (optional) is kept on the sale.
ALTER TABLE "customers" ADD COLUMN "is_walk_in" BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX "customers_single_walk_in" ON "customers" ("is_walk_in") WHERE "is_walk_in";

ALTER TABLE "sales" ADD COLUMN "buyer_name" TEXT, ADD COLUMN "buyer_phone" TEXT, ADD COLUMN "buyer_address" TEXT;
