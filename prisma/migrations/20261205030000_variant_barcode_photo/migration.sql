ALTER TABLE "variants" ADD COLUMN "barcode" TEXT;
ALTER TABLE "variants" ADD COLUMN "image_url" TEXT;
CREATE UNIQUE INDEX "variants_barcode_key" ON "variants"("barcode");
ALTER TABLE "receipts" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'RECEIPT';
