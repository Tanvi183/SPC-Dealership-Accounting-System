-- One sync run at a time: a run claims this lease and clears it when it finishes.
ALTER TABLE "sync_settings" ADD COLUMN "run_lock_until" TIMESTAMP(3);
