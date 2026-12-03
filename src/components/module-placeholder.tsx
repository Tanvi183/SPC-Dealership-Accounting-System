import { CheckCircle2, Clock, ShieldCheck } from "lucide-react";
import { PageHeader } from "./page-header";

interface ModulePlaceholderProps {
  title: string;
  description: string;
  phase: string;
  plannedCapabilities: string[];
  roleNote: string;
}

/** Screen for a module that is planned but not built yet. */
export function ModulePlaceholder({
  title,
  description,
  phase,
  plannedCapabilities,
  roleNote,
}: ModulePlaceholderProps) {
  return (
    <div>
      <PageHeader title={title} description={description} />

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
        <div className="flex flex-col items-start gap-4 border-b border-slate-100 bg-gradient-to-br from-indigo-50/70 to-white p-6 sm:flex-row sm:items-center sm:p-8">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-600">
            <Clock className="h-6 w-6" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-slate-900">Coming soon</h2>
              <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                Planned for {phase}
              </span>
            </div>
            <p className="mt-1 text-sm text-slate-600">
              This section is not available yet. Here is what it will do once it is built.
            </p>
          </div>
        </div>

        <div className="p-6 sm:p-8">
          <ul className="grid gap-3 sm:grid-cols-2">
            {plannedCapabilities.map((item) => (
              <li
                key={item}
                className="flex items-start gap-3 rounded-lg border border-slate-100 bg-slate-50/60 p-3.5 text-sm leading-relaxed text-slate-700"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-indigo-400" aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
          </ul>

          <p className="mt-6 inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-100">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            {roleNote}
          </p>
        </div>
      </div>
    </div>
  );
}
