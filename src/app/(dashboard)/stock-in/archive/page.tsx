import { requirePagePermission } from "@/lib/auth-guards";
import { getCurrency } from "@/lib/settings";
import { listArchive } from "@/lib/archive";
import { PageHeader } from "@/components/page-header";
import { ArchiveTable } from "../../archive/archive-table";

export default async function ArchivePage() {
  const session = await requirePagePermission("history:view_all");
  const [rows, currency] = await Promise.all([listArchive("StockIn"), getCurrency()]);
  return (
    <div className="space-y-5">
      <PageHeader
        back={{ href: "/stock-in", label: "Back to Stock In" }}
        title="Deleted stock-ins"
        description="Kept as they were when deleted. They no longer count in stock, balances or reports. The Admin can restore one, or delete it forever."
      />
      <ArchiveTable rows={rows} currency={currency} isAdmin={session.user.role === "ADMIN"} />
    </div>
  );
}
