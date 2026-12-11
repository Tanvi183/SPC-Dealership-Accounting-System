-- Discount the company gave on a delivery: lowers what is owed, a gain in profit.
ALTER TABLE "stock_ins" ADD COLUMN "discount" DECIMAL(14,2) NOT NULL DEFAULT 0;
