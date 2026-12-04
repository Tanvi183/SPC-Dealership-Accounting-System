-- CreateTable
CREATE TABLE "entry_change_requests" (
    "id" TEXT NOT NULL,
    "entry_type" TEXT NOT NULL,
    "entry_id" TEXT NOT NULL,
    "entry_label" TEXT,
    "wants_correction" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT NOT NULL,
    "status" "ChangeRequestStatus" NOT NULL DEFAULT 'PENDING',
    "requested_by" TEXT NOT NULL,
    "decided_by" TEXT,
    "decided_at" TIMESTAMP(3),
    "decision_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "entry_change_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "entry_change_requests_entry_type_entry_id_idx" ON "entry_change_requests"("entry_type", "entry_id");

-- CreateIndex
CREATE INDEX "entry_change_requests_status_created_at_idx" ON "entry_change_requests"("status", "created_at");

-- AddForeignKey
ALTER TABLE "entry_change_requests" ADD CONSTRAINT "entry_change_requests_requested_by_fkey" FOREIGN KEY ("requested_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entry_change_requests" ADD CONSTRAINT "entry_change_requests_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
