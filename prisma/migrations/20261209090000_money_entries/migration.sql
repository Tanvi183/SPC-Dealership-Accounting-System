-- Money book: investments and transfers between cash, bank and mobile banking.
CREATE TYPE "MoneyEntryType" AS ENUM ('INVESTMENT', 'TRANSFER');

CREATE TABLE "money_entries" (
    "id" TEXT NOT NULL,
    "type" "MoneyEntryType" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "from_method" "PaymentMethod",
    "to_method" "PaymentMethod" NOT NULL,
    "entry_date" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "money_entries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "money_entries_amount_positive" CHECK ("amount" > 0),
    CONSTRAINT "money_entries_transfer_shape" CHECK (
      ("type" = 'INVESTMENT' AND "from_method" IS NULL) OR
      ("type" = 'TRANSFER' AND "from_method" IS NOT NULL AND "from_method" <> "to_method")
    )
);

CREATE INDEX "money_entries_entry_date_idx" ON "money_entries"("entry_date");

ALTER TABLE "money_entries" ADD CONSTRAINT "money_entries_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
