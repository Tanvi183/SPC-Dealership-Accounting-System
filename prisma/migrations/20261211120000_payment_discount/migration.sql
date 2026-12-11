-- Settlement discount on a customer payment: forgiven part of the due, not money received.
ALTER TABLE "payments" ADD COLUMN "discount" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "payments" ADD COLUMN "discount_reason" TEXT;
