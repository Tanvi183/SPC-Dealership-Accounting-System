import { prisma } from "@/lib/prisma";
import { UserFacingError } from "@/lib/errors";
import { getBusinessTimeZone } from "@/lib/settings";
import { appendRows, clearTab, ensureTab, listTabs, sheetsCredentials } from "./google";
import { SHEET_HEADERS, SYNC_ENTITIES, buildSheetRow } from "./rows";

export const MAX_ATTEMPTS = 5;
/** Longer than any run can take (Vercel functions stop well before this). */
const LEASE_MS = 10 * 60 * 1000;

/**
 * Runs `fn` only if no other sync run holds the lease. Without it a cron run and a manual
 * "Sync now" could read the same queued jobs and append every row to the sheet twice.
 */
async function withSyncLease<T>(busy: T, fn: () => Promise<T>): Promise<T> {
  const now = new Date();
  const claimed = await prisma.syncSetting.updateMany({
    where: { id: "default", OR: [{ runLockUntil: null }, { runLockUntil: { lt: now } }] },
    data: { runLockUntil: new Date(now.getTime() + LEASE_MS) },
  });
  if (claimed.count === 0) return busy;
  try {
    return await fn();
  } finally {
    await prisma.syncSetting.update({ where: { id: "default" }, data: { runLockUntil: null } }).catch(() => undefined);
  }
}

export interface SyncRunResult {
  status: "ok" | "skipped" | "error";
  message: string;
  sent: number;
  failed: number;
}

export async function syncConfig() {
  const setting = await prisma.syncSetting.findUnique({ where: { id: "default" } });
  return {
    spreadsheetId: setting?.spreadsheetId ?? null,
    isEnabled: setting?.isEnabled ?? false,
    lastRunAt: setting?.lastRunAt ?? null,
    hasCredentials: sheetsCredentials() !== null,
  };
}

/**
 * Sends queued jobs to Google Sheets, oldest first, grouped by tab. Each tab's batch is appended
 * in one call; on failure the batch is marked FAILED with the error and retried on a later run
 * (up to MAX_ATTEMPTS). The database stays the source of truth: sync never blocks approvals.
 */
export async function runSyncBatch(limit = 200): Promise<SyncRunResult> {
  const cfg = await syncConfig();
  if (!cfg.isEnabled) return { status: "skipped", message: "Sync is turned off.", sent: 0, failed: 0 };
  if (!cfg.hasCredentials) return { status: "skipped", message: "Google service account credentials are not set.", sent: 0, failed: 0 };
  if (!cfg.spreadsheetId) return { status: "skipped", message: "No spreadsheet ID set.", sent: 0, failed: 0 };
  const spreadsheetId = cfg.spreadsheetId;
  return withSyncLease<SyncRunResult>(
    { status: "skipped", message: "Another sync run is in progress. Try again in a minute.", sent: 0, failed: 0 },
    () => sendQueued(spreadsheetId, limit)
  );
}

async function markFailed(ids: string[], lastError: string) {
  await prisma.syncJob.updateMany({
    where: { id: { in: ids } },
    data: { status: "FAILED", attempts: { increment: 1 }, lastError: lastError.slice(0, 500) },
  });
}

async function sendQueued(spreadsheetId: string, limit: number): Promise<SyncRunResult> {
  const jobs = await prisma.syncJob.findMany({
    where: { OR: [{ status: "PENDING" }, { status: "FAILED", attempts: { lt: MAX_ATTEMPTS } }] },
    orderBy: { createdAt: "asc" },
    take: limit,
  });
  if (jobs.length === 0) {
    await prisma.syncSetting.update({ where: { id: "default" }, data: { lastRunAt: new Date() } });
    return { status: "ok", message: "Nothing to send.", sent: 0, failed: 0 };
  }

  const tz = await getBusinessTimeZone();
  let tabs: string[];
  try {
    tabs = await listTabs(spreadsheetId);
  } catch (e) {
    return { status: "error", message: (e as Error).message, sent: 0, failed: 0 };
  }

  const byTab = new Map<string, typeof jobs>();
  for (const j of jobs) byTab.set(j.tab, [...(byTab.get(j.tab) ?? []), j]);
  let sent = 0;
  let failed = 0;
  let lastError = "";
  for (const [tab, group] of byTab) {
    // A row that cannot be built (bad data) fails on its own; it must not hold back the rest.
    const rows = [];
    const ready: typeof group = [];
    for (const j of group) {
      try {
        const row = await buildSheetRow(j.entity, j.entityId, j.action, tz);
        if (row) rows.push(row);
        ready.push(j);
      } catch (e) {
        lastError = `${j.entity} ${j.entityId}: ${(e as Error).message}`;
        await markFailed([j.id], lastError);
        failed += 1;
      }
    }
    if (ready.length === 0) continue;
    try {
      const entity = ready[0]!.entity;
      await ensureTab(spreadsheetId, tab, SHEET_HEADERS[entity] ?? ["Action", "Id"], tabs);
      if (rows.length) await appendRows(spreadsheetId, tab, rows);
      await prisma.syncJob.updateMany({ where: { id: { in: ready.map((j) => j.id) } }, data: { status: "DONE", doneAt: new Date(), lastError: null } });
      sent += ready.length;
    } catch (e) {
      lastError = (e as Error).message;
      await markFailed(ready.map((j) => j.id), lastError);
      failed += ready.length;
    }
  }
  await prisma.syncSetting.update({ where: { id: "default" }, data: { lastRunAt: new Date() } });
  return failed
    ? { status: "error", message: `${failed} rows failed: ${lastError.slice(0, 300)}`, sent, failed }
    : { status: "ok", message: `Sent ${sent} rows.`, sent, failed };
}

/** Failed jobs that ran out of attempts go back to PENDING with a fresh count. */
export async function retryFailedJobs(): Promise<number> {
  const r = await prisma.syncJob.updateMany({ where: { status: "FAILED" }, data: { status: "PENDING", attempts: 0 } });
  return r.count;
}

/**
 * Rebuild: clears every tab and queues all approved and cancelled entries again, in order.
 * Use after pointing the sync at a new spreadsheet or if the sheet was edited by hand.
 */
export async function rebuildSheets(): Promise<number> {
  const cfg = await syncConfig();
  if (!cfg.hasCredentials || !cfg.spreadsheetId) throw new Error("Set the spreadsheet ID and credentials first.");
  const spreadsheetId = cfg.spreadsheetId;
  const queued = await withSyncLease<number | null>(null, () => requeueEverything(spreadsheetId));
  if (queued === null) throw new UserFacingError("A sync run is in progress. Try the rebuild again in a minute.");
  return queued;
}

async function requeueEverything(spreadsheetId: string): Promise<number> {
  const cfg = { spreadsheetId };
  const tabs = await listTabs(cfg.spreadsheetId);
  const TAB: Record<string, string> = {
    StockIn: "Stock In",
    Sale: "Sales",
    SaleReturn: "Returns",
    StockAdjustment: "Stock Adjustments",
    Expense: "Expenses",
    Payment: "Payments",
    PartnerTransaction: "Partner Transactions",
  };
  for (const entity of SYNC_ENTITIES) if (tabs.includes(TAB[entity]!)) await clearTab(cfg.spreadsheetId, TAB[entity]!);

  await prisma.syncJob.deleteMany({});
  const select = { id: true, status: true, approvedAt: true, cancelledAt: true } as const;
  const where = { status: { in: ["APPROVED", "CANCELLED"] as Array<"APPROVED" | "CANCELLED"> }, approvedAt: { not: null } };
  const lists = await Promise.all([
    prisma.stockIn.findMany({ where, select }).then((r) => r.map((x) => ({ ...x, entity: "StockIn" }))),
    prisma.sale.findMany({ where, select }).then((r) => r.map((x) => ({ ...x, entity: "Sale" }))),
    prisma.saleReturn.findMany({ where, select }).then((r) => r.map((x) => ({ ...x, entity: "SaleReturn" }))),
    prisma.stockAdjustment.findMany({ where, select }).then((r) => r.map((x) => ({ ...x, entity: "StockAdjustment" }))),
    prisma.expense.findMany({ where, select }).then((r) => r.map((x) => ({ ...x, entity: "Expense" }))),
    prisma.payment.findMany({ where, select }).then((r) => r.map((x) => ({ ...x, entity: "Payment" }))),
    prisma.partnerTransaction.findMany({ where, select }).then((r) => r.map((x) => ({ ...x, entity: "PartnerTransaction" }))),
  ]);
  const jobs: Array<{ entity: string; entityId: string; action: string; tab: string; createdAt: Date }> = [];
  for (const e of lists.flat()) {
    jobs.push({ entity: e.entity, entityId: e.id, action: "APPROVED", tab: TAB[e.entity]!, createdAt: e.approvedAt! });
    if (e.status === "CANCELLED" && e.cancelledAt) {
      jobs.push({ entity: e.entity, entityId: e.id, action: "CANCELLED", tab: TAB[e.entity]!, createdAt: e.cancelledAt });
    }
  }
  jobs.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  if (jobs.length) await prisma.syncJob.createMany({ data: jobs, skipDuplicates: true });
  return jobs.length;
}
