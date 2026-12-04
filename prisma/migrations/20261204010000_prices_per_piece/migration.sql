-- Prices become per PIECE (they were per box). Divide each stored box price by its pieces-per-box,
-- rounded to 2 dp. Stored line totals (stock_in_items.line_total, sale_items.line_total, ...) are
-- NOT touched, so past documents and balances stay exactly as they were.

UPDATE "variants"
SET "purchase_price" = ROUND("purchase_price" / GREATEST("units_per_box", 1), 2),
    "selling_price"  = ROUND("selling_price"  / GREATEST("units_per_box", 1), 2);

UPDATE "price_history" ph
SET "purchase_price" = ROUND(ph."purchase_price" / GREATEST(v."units_per_box", 1), 2),
    "selling_price"  = ROUND(ph."selling_price"  / GREATEST(v."units_per_box", 1), 2)
FROM "variants" v
WHERE v."id" = ph."variant_id";

ALTER TABLE "stock_in_items" RENAME COLUMN "box_price" TO "unit_price";
UPDATE "stock_in_items" SET "unit_price" = ROUND("unit_price" / GREATEST("units_per_box", 1), 2);

ALTER TABLE "sale_items" RENAME COLUMN "box_price" TO "unit_price";
ALTER TABLE "sale_items" RENAME COLUMN "list_box_price" TO "list_unit_price";
UPDATE "sale_items"
SET "unit_price"      = ROUND("unit_price"      / GREATEST("units_per_box", 1), 2),
    "list_unit_price" = ROUND("list_unit_price" / GREATEST("units_per_box", 1), 2);

-- Pending catalog change requests carry box prices in their JSON; convert those too.
UPDATE "change_requests" cr
SET "proposed_change" =
  CASE WHEN cr."proposed_change" ? 'purchasePrice'
       THEN jsonb_set(cr."proposed_change", '{purchasePrice}',
            to_jsonb(ROUND((cr."proposed_change"->>'purchasePrice')::numeric / u.per_box, 2)::text))
       ELSE cr."proposed_change" END
FROM (
  SELECT c."id",
         GREATEST(COALESCE((c."proposed_change"->>'unitsPerBox')::numeric,
                           (SELECT v."units_per_box" FROM "variants" v WHERE v."id" = c."entity_id"), 1), 1) AS per_box
  FROM "change_requests" c
) u
WHERE u."id" = cr."id" AND cr."status" = 'PENDING' AND cr."proposed_change" ? 'purchasePrice';

UPDATE "change_requests" cr
SET "proposed_change" =
  jsonb_set(cr."proposed_change", '{sellingPrice}',
            to_jsonb(ROUND((cr."proposed_change"->>'sellingPrice')::numeric / u.per_box, 2)::text))
FROM (
  SELECT c."id",
         GREATEST(COALESCE((c."proposed_change"->>'unitsPerBox')::numeric,
                           (SELECT v."units_per_box" FROM "variants" v WHERE v."id" = c."entity_id"), 1), 1) AS per_box
  FROM "change_requests" c
) u
WHERE u."id" = cr."id" AND cr."status" = 'PENDING' AND cr."proposed_change" ? 'sellingPrice';
