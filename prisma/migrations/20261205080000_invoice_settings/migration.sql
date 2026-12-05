-- Business details printed on invoices: letterhead, bank details and signature block.
ALTER TABLE "settings" ADD COLUMN "tagline" TEXT, ADD COLUMN "website" TEXT, ADD COLUMN "bank_details" TEXT, ADD COLUMN "signatory_name" TEXT, ADD COLUMN "signatory_title" TEXT, ADD COLUMN "signatory_phone" TEXT;
