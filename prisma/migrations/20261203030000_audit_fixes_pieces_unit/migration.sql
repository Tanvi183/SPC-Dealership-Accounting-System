-- Audit fixes (Task 1). See docs/BUILD_PLAN.md "Decisions".

-- Session versioning: a bump signs the user out everywhere.
ALTER TABLE "users" ADD COLUMN "session_version" INTEGER NOT NULL DEFAULT 0;

-- Stock is kept in whole PIECES. No stock movement exists yet, so this only relabels the unit.
ALTER TABLE "variants" ALTER COLUMN "base_unit" SET DEFAULT 'PIECE';
UPDATE "variants" SET "base_unit" = 'PIECE' WHERE "base_unit" <> 'PIECE';

-- Pieces per box must be a whole number >= 1. NOT VALID: enforced for every new or updated row
-- without failing the deploy if an older variant has a fractional value; fix such rows, then run
--   ALTER TABLE "variants" VALIDATE CONSTRAINT "variants_units_per_box_whole";
ALTER TABLE "variants"
  ADD CONSTRAINT "variants_units_per_box_whole"
  CHECK ("units_per_box" >= 1 AND "units_per_box" = trunc("units_per_box")) NOT VALID;

-- Every movement carries its cost per piece; weighted average cost is derived from the ledger.
ALTER TABLE "stock_movements" ADD COLUMN "unit_cost" DECIMAL(14,4) NOT NULL DEFAULT 0;

ALTER TABLE "stock_movements"
  ADD CONSTRAINT "stock_movements_quantity_whole_pieces" CHECK ("quantity" = trunc("quantity"));

ALTER TABLE "stock_movements"
  ADD CONSTRAINT "stock_movements_unit_cost_nonnegative" CHECK ("unit_cost" >= 0);

-- The trigram indexes already exist (migration 20261203020000); they are now also declared in
-- schema.prisma so `prisma migrate dev` no longer tries to drop them. Kept idempotent.
CREATE INDEX IF NOT EXISTS "products_code_trgm_idx" ON "products" USING GIN ("code" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "products_name_trgm_idx" ON "products" USING GIN ("name" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "variants_sku_trgm_idx" ON "variants" USING GIN ("sku" gin_trgm_ops);
