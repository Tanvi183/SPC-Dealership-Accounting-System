-- Delivery costs (truck fare, unloading labour...) entered on a stock-in become ordinary expenses
-- linked to it: they are approved, rejected or cancelled together with the delivery.
ALTER TABLE "expenses" ADD COLUMN "stock_in_id" TEXT;
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_stock_in_id_fkey" FOREIGN KEY ("stock_in_id") REFERENCES "stock_ins"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "expenses_stock_in_id_idx" ON "expenses"("stock_in_id");
