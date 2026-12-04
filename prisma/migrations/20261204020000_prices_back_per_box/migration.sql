-- Undo 20261204010000_prices_per_piece: prices go back to PER BOX.
-- Each per-piece price is multiplied by its pieces-per-box (2 dp). Stored line totals are not
-- touched. Note: the earlier per-piece rounding cannot be fully undone (e.g. 850 / 12 = 70.83,
-- and 70.83 x 12 = 849.96), so some box prices may be a few paisa off: check them on Products.

UPDATE "variants"
SET "purchase_price" = ROUND("purchase_price" * GREATEST("units_per_box", 1), 2),
    "selling_price"  = ROUND("selling_price"  * GREATEST("units_per_box", 1), 2);

UPDATE "price_history" ph
SET "purchase_price" = ROUND(ph."purchase_price" * GREATEST(v."units_per_box", 1), 2),
    "selling_price"  = ROUND(ph."selling_price"  * GREATEST(v."units_per_box", 1), 2)
FROM "variants" v
WHERE v."id" = ph."variant_id";

UPDATE "stock_in_items" SET "unit_price" = ROUND("unit_price" * GREATEST("units_per_box", 1), 2);
ALTER TABLE "stock_in_items" RENAME COLUMN "unit_price" TO "box_price";

UPDATE "sale_items"
SET "unit_price"      = ROUND("unit_price"      * GREATEST("units_per_box", 1), 2),
    "list_unit_price" = ROUND("list_unit_price" * GREATEST("units_per_box", 1), 2);
ALTER TABLE "sale_items" RENAME COLUMN "unit_price" TO "box_price";
ALTER TABLE "sale_items" RENAME COLUMN "list_unit_price" TO "list_box_price";

-- Pending catalog change requests carry prices in their JSON; convert those back too.
UPDATE "change_requests" cr
SET "proposed_change" = jsonb_set(cr."proposed_change", '{purchasePrice}',
      to_jsonb(ROUND((cr."proposed_change"->>'purchasePrice')::numeric * u.per_box, 2)::text))
FROM (
  SELECT c."id",
         GREATEST(COALESCE((c."proposed_change"->>'unitsPerBox')::numeric,
                           (SELECT v."units_per_box" FROM "variants" v WHERE v."id" = c."entity_id"), 1), 1) AS per_box
  FROM "change_requests" c
) u
WHERE u."id" = cr."id" AND cr."status" = 'PENDING' AND cr."proposed_change" ? 'purchasePrice';

UPDATE "change_requests" cr
SET "proposed_change" = jsonb_set(cr."proposed_change", '{sellingPrice}',
      to_jsonb(ROUND((cr."proposed_change"->>'sellingPrice')::numeric * u.per_box, 2)::text))
FROM (
  SELECT c."id",
         GREATEST(COALESCE((c."proposed_change"->>'unitsPerBox')::numeric,
                           (SELECT v."units_per_box" FROM "variants" v WHERE v."id" = c."entity_id"), 1), 1) AS per_box
  FROM "change_requests" c
) u
WHERE u."id" = cr."id" AND cr."status" = 'PENDING' AND cr."proposed_change" ? 'sellingPrice';
