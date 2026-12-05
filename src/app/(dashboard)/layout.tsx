import { requireSession } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { countPendingEntries } from "@/lib/entries/pending";
import { getNavItemsForRole, hasPermission } from "@/lib/permissions";
import { getBusinessTimeZone } from "@/lib/settings";
import { DashboardShell } from "@/components/dashboard-shell";
import { ConfirmProvider } from "@/components/confirm-dialog";

async function getPendingCount(userId: string, role: "ADMIN" | "MANAGER" | "SHAREHOLDER") {
  if (role === "SHAREHOLDER") return 0;
  try {
    // Catalog change requests plus business entries waiting for the Admin.
    const mineOnly = role === "ADMIN" ? {} : { requestedById: userId };
    const [requests, entryRequests, entries, newCustomers] = await Promise.all([
      prisma.changeRequest.count({ where: { status: "PENDING", ...mineOnly } }),
      prisma.entryChangeRequest.count({ where: { status: "PENDING", ...mineOnly } }),
      countPendingEntries(role === "ADMIN" ? undefined : userId),
      prisma.customer.count({ where: { approvalStatus: "PENDING", deletedAt: null, ...(role === "ADMIN" ? {} : { createdById: userId }) } }),
    ]);
    return requests + entryRequests + entries + newCustomers;
  } catch {
    return 0;
  }
}

async function getBusinessName() {
  try {
    const setting = await prisma.setting.findUnique({
      where: { id: "default" },
      select: { businessName: true },
    });
    return setting?.businessName ?? "SPC Dealership";
  } catch {
    return "SPC Dealership";
  }
}

/** "Thu, 3 Dec 2026" in the business time zone (not the server's or the browser's). */
async function getTodayLabel() {
  try {
    const timeZone = await getBusinessTimeZone();
    return new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone }).format(new Date());
  } catch {
    return "";
  }
}

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession();
  const navItems = getNavItemsForRole(session.user.role);
  const [pendingCount, businessName, todayLabel] = await Promise.all([
    getPendingCount(session.user.id, session.user.role),
    getBusinessName(),
    getTodayLabel(),
  ]);

  return (
    <DashboardShell
      user={{
        name: session.user.name,
        email: session.user.email,
        role: session.user.role,
      }}
      navItems={navItems}
      pendingCount={pendingCount}
      businessName={businessName}
      canCreate={hasPermission(session.user.role, "entries:create")}
      todayLabel={todayLabel}
    >
      <ConfirmProvider>{children}</ConfirmProvider>
    </DashboardShell>
  );
}
