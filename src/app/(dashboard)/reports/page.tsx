import Link from "next/link";
import { Download } from "lucide-react";
import { requireSession } from "@/lib/auth-guards";
import { redirect } from "next/navigation";
import { getCurrency } from "@/lib/settings";
import { formatCurrency } from "@/lib/format";
import { buildReport, isReportKey, reportsFor, REPORTS, type ReportCell, type ReportColumn } from "@/lib/reports";
import { readReportRange } from "@/lib/report-range";
import { PageHeader } from "@/components/page-header";
import { RangePicker } from "@/components/entries/range-picker";
import { PrintButton } from "@/components/entries/print-button";
import { Table, td, tdNum, th } from "@/components/entries/ui";

function cell(v: ReportCell, col: ReportColumn, currency: string) {
  if (v === null || v === "") return "";
  if (col.kind === "money" && typeof v === "number") return formatCurrency(v, currency);
  if (col.kind === "number" && typeof v === "number") return v.toLocaleString("en");
  return String(v);
}

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireSession();
  const allowed = reportsFor(session.user.role);
  if (allowed.length === 0) redirect("/dashboard");
  const sp = await searchParams;
  const requested = typeof sp.report === "string" ? sp.report : "";
  const key = isReportKey(requested) && allowed.includes(requested) ? requested : allowed[0]!;
  const range = await readReportRange(sp, "month");
  const [table, currency] = await Promise.all([buildReport(key, range.range, session.user.role), getCurrency()]);
  const periodQs = new URLSearchParams({ period: range.preset, ...(range.preset === "custom" ? { from: range.from, to: range.to } : {}) });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Reports"
        description="Built from approved entries only. Download as Excel or PDF."
        actions={
          <div className="flex flex-wrap gap-2 print:hidden">
            <a
              href={`/api/reports/export?report=${key}&${periodQs}`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
            >
              <Download className="h-4 w-4" /> Excel
            </a>
            <a
              href={`/api/reports/export?report=${key}&format=pdf&${periodQs}`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-rose-800"
            >
              <Download className="h-4 w-4" /> PDF
            </a>
            <a
              href={`/api/reports/export?report=all&${periodQs}`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-4 w-4" /> All (Excel)
            </a>
            <a
              href={`/api/reports/export?report=all&format=pdf&${periodQs}`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-4 w-4" /> All (PDF)
            </a>
            <PrintButton label="Print" />
          </div>
        }
      />
      <nav className="flex flex-wrap gap-2 print:hidden">
        {allowed.map((k) => (
          <Link
            key={k}
            href={`/reports?report=${k}&${periodQs}`}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${k === key ? "bg-indigo-700 text-white" : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}
          >
            {REPORTS[k].title}
          </Link>
        ))}
      </nav>
      <div className="print:hidden">
        <RangePicker action="/reports" value={range} extra={{ report: key }} />
      </div>
      <h2 className="text-lg font-semibold text-slate-900">
        {table.title} <span className="text-sm font-normal text-slate-500">· {range.label}</span>
      </h2>
      <Table
        head={
          <tr>
            {table.columns.map((c) => (
              <th key={c.label} className={`${th} ${c.kind === "text" ? "" : "text-right"}`}>
                {c.label}
              </th>
            ))}
          </tr>
        }
        empty="Nothing to show for this period."
      >
        {table.rows.map((row, i) => (
          <tr key={i}>
            {row.map((v, j) => (
              <td key={j} className={table.columns[j]!.kind === "text" ? td : tdNum}>
                {cell(v, table.columns[j]!, currency)}
              </td>
            ))}
          </tr>
        ))}
        {table.totals && table.rows.length > 0 && (
          <tr className="bg-slate-50 font-semibold">
            {table.totals.map((v, j) => (
              <td key={j} className={table.columns[j]!.kind === "text" ? td : tdNum}>
                {cell(v, table.columns[j]!, currency)}
              </td>
            ))}
          </tr>
        )}
      </Table>
    </div>
  );
}
