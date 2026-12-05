-- Each product is priced per PIECE or per SQFT (square foot). Existing products and documents stay
-- per piece. Entry lines keep the basis they were priced on, so old documents never change.
CREATE TYPE "PriceBasis" AS ENUM ('PIECE', 'SQFT');

ALTER TABLE "variants"       ADD COLUMN "price_basis" "PriceBasis" NOT NULL DEFAULT 'PIECE';
ALTER TABLE "price_history"  ADD COLUMN "price_basis" "PriceBasis" NOT NULL DEFAULT 'PIECE';
ALTER TABLE "stock_in_items" ADD COLUMN "price_basis" "PriceBasis" NOT NULL DEFAULT 'PIECE';
ALTER TABLE "sale_items"     ADD COLUMN "price_basis" "PriceBasis" NOT NULL DEFAULT 'PIECE';
