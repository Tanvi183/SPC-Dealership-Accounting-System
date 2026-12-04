-- The low-stock alert was counted in boxes; it is now counted in pieces (stock is kept in pieces).
-- Existing alerts keep their meaning: boxes x pieces per box.
UPDATE "variants" SET "low_stock_level" = "low_stock_level" * "units_per_box";
