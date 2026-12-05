-- Customers added by a Manager wait for the Admin (PENDING). Existing customers stay APPROVED.
ALTER TABLE "customers" ADD COLUMN "approval_status" TEXT NOT NULL DEFAULT 'APPROVED';
CREATE INDEX "customers_approval_status_idx" ON "customers"("approval_status");
