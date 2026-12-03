import { AlertTriangle } from "lucide-react";

/**
 * Shown when a page's database query fails, so an empty list is never mistaken for "no data"
 * (for example, an Approvals inbox that looks clear while the database is unreachable).
 */
export function LoadErrorBanner({ what }: { what: string }) {
  return (
    <div
      role="alert"
      className="mb-5 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>
        Could not load {what} from the database. The list below may be incomplete or empty. Refresh the page, and
        if this continues check the database connection.
      </span>
    </div>
  );
}
