-- Opening stock: an adjustment that adds stock on hand before using the system, kept out of profit.
ALTER TABLE "stock_adjustments" ADD COLUMN "is_opening" BOOLEAN NOT NULL DEFAULT false;
