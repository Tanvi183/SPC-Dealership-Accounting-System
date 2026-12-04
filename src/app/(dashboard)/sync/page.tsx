import { requirePagePermission } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { formatDateTime } from "@/lib/format";
import { MAX_ATTEMPTS, syncConfig } from "@/lib/sheets/worker";
import { PageHeader } from "@/components/page-header";
import { Card, Stat, Table, td, th } from "@/components/entries/ui";
import { SyncControls } from "./sync-client";

export default async function SyncPage() {
  await requirePagePermission("sync:manage");
  const [cfg, counts, failed] = await Promise.all([
    syncConfig(),
    prisma.syncJob.groupBy({ by: ["status"], _count: true }),
    prisma.syncJob.findMany({ where: { status: "FAILED" }, orderBy: { createdAt: "desc" }, take: 20 }),
  ]);
  const count = (s: string) => counts.find((c) => c.status === s)?._count ?? 0;
  const ready = cfg.hasCredentials && Boolean(cfg.spreadsheetId);

  return (
    <div className="max-w-4xl space-y-5">
      <PageHeader
        title="Google Sheets Backup"
        description="One-way copy of every approved and cancelled entry to a Google Sheet. The database is always the source of truth."
      />
      {!cfg.hasCredentials && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">Credentials not set</p>
          <p className="mt-1">
            Create a Google Cloud service account with the Sheets API enabled, then set <code>GOOGLE_SERVICE_ACCOUNT_EMAIL</code> and{" "}
            <code>GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY</code> in the environment and redeploy. Share the spreadsheet with the service account email as
            Editor. Entries are queued meanwhile and nothing is lost.
          </p>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Waiting" value={String(count("PENDING"))} />
        <Stat label="Sent" value={String(count("DONE"))} tone="green" />
        <Stat label="Failed" value={String(count("FAILED"))} tone={count("FAILED") ? "red" : undefined} />
        <Stat label="Last run" value={cfg.lastRunAt ? formatDateTime(cfg.lastRunAt) : "Never"} />
      </div>
      <Card title="Settings">
        <SyncControls spreadsheetId={cfg.spreadsheetId ?? ""} isEnabled={cfg.isEnabled} ready={ready} />
        <p className="mt-3 text-xs text-slate-500">
          Runs automatically once a day (Vercel Cron, needs <code>CRON_SECRET</code>) and whenever you press “Send now”. A failed row is retried up to{" "}
          {MAX_ATTEMPTS} times.
        </p>
      </Card>
      {failed.length > 0 && (
        <Card title="Recent failures">
          <Table
            head={
              <tr>
                <th className={th}>Tab</th>
                <th className={th}>Action</th>
                <th className={th}>Attempts</th>
                <th className={th}>Error</th>
              </tr>
            }
          >
            {failed.map((j) => (
              <tr key={j.id}>
                <td className={td}>{j.tab}</td>
                <td className={td}>{j.action}</td>
                <td className={td}>{j.attempts}</td>
                <td className={`${td} text-xs text-red-700`}>{j.lastError}</td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
    </div>
  );
}
