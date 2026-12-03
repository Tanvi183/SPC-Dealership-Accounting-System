import type { Tx } from "@/lib/entries/types";

/**
 * Queues a row for the one-way Google Sheets backup (System Design 18). Called inside the same
 * transaction as the approval or cancellation, so a job exists if and only if the change was
 * committed. (entity, entityId, action) is unique: enqueuing twice is a no-op, so retries never
 * duplicate sheet rows. The worker that sends jobs to Google is built in Phase 4.
 */
export async function enqueueSyncJob(
  tx: Pick<Tx, "syncJob">,
  job: { entity: string; entityId: string; action: "APPROVED" | "CANCELLED"; tab: string }
): Promise<void> {
  await tx.syncJob.upsert({
    where: {
      entity_entityId_action: {
        entity: job.entity,
        entityId: job.entityId,
        action: job.action,
      },
    },
    create: {
      entity: job.entity,
      entityId: job.entityId,
      action: job.action,
      tab: job.tab,
    },
    update: {},
  });
}
