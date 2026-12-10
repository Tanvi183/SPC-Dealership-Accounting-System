-- The low-stock alert is now in SQ FT for products that have a coverage figure (sq ft per box
-- other than 1, the "not measured" value); products without coverage keep it in pieces.
-- Existing alerts keep their meaning: pieces x sq ft per piece.
UPDATE "variants"
SET "low_stock_level" = ROUND("low_stock_level" * "sqft_per_box" / "units_per_box", 4)
WHERE "sqft_per_box" <> 1 AND "units_per_box" > 0;
