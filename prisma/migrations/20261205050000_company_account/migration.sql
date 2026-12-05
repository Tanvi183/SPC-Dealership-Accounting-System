-- Company account (the dealer buys from one company): business details on the supplier.
ALTER TABLE "suppliers" ADD COLUMN "contact_person" TEXT;
ALTER TABLE "suppliers" ADD COLUMN "email" TEXT;
ALTER TABLE "suppliers" ADD COLUMN "dealer_code" TEXT;
ALTER TABLE "suppliers" ADD COLUMN "credit_limit" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "suppliers" ADD COLUMN "payment_terms_days" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_credit_limit_nonneg" CHECK ("credit_limit" >= 0);
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_terms_range" CHECK ("payment_terms_days" BETWEEN 0 AND 365);
