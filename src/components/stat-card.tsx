import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";

export type StatTone = "slate" | "indigo" | "emerald" | "amber" | "sky";

const TONES: Record<StatTone, { icon: string; ring: string }> = {
  slate: { icon: "bg-slate-100 text-slate-700", ring: "group-hover:ring-slate-300" },
  indigo: { icon: "bg-indigo-50 text-indigo-600", ring: "group-hover:ring-indigo-200" },
  emerald: { icon: "bg-emerald-50 text-emerald-600", ring: "group-hover:ring-emerald-200" },
  amber: { icon: "bg-amber-50 text-amber-600", ring: "group-hover:ring-amber-200" },
  sky: { icon: "bg-sky-50 text-sky-600", ring: "group-hover:ring-sky-200" },
};

/** A headline number with a label, an icon and (optionally) a link to the page behind it. */
export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = "slate",
  href,
}: {
  label: string;
  value: string;
  hint: string;
  icon: React.ReactNode;
  tone?: StatTone;
  href?: string;
}) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <p className="text-[15px] font-semibold text-slate-800">{label}</p>
        <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-lg", TONES[tone].icon)}>
          {icon}
        </span>
      </div>
      <p className="mt-3 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">{value}</p>
      <p className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
        <span>{hint}</span>
        {href && (
          <ArrowUpRight
            className="h-4 w-4 shrink-0 text-slate-300 transition group-hover:text-slate-600"
            aria-hidden="true"
          />
        )}
      </p>
    </>
  );

  const base =
    "group block rounded-xl border border-slate-200 bg-white p-5 shadow-2xs ring-1 ring-transparent transition";

  return href ? (
    <Link href={href} className={cn(base, "hover:shadow-sm", TONES[tone].ring)}>
      {body}
    </Link>
  ) : (
    <div className={base}>{body}</div>
  );
}
