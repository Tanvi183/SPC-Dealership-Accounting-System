import { requireSession } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { countPendingEntries } from "@/lib/entries/pending";
import { getNavItemsForRole } from "@/lib/permissions";
import { DashboardShell } from "@/components/dashboard-shell";

async function getPendingCount(userId: string, role: "ADMIN" | "MANAGER" | "SHAREHOLDER") {
  if (role === "SHAREHOLDER") return 0;
  try {
    // Catalog change requests plus business entries waiting for the Admin.
    const [requests, entries] = await Promise.all([
      prisma.changeRequest.count({
        where: role === "ADMIN" ? { status: "PENDING" } : { status: "PENDING", requestedById: userId },
      }),
      countPendingEntries(role === "ADMIN" ? undefined : userId),
    ]);
    return requests + entries;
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

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession();
  const navItems = getNavItemsForRole(session.user.role);
  const [pendingCount, businessName] = await Promise.all([
    getPendingCount(session.user.id, session.user.role),
    getBusinessName(),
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
    >
      {children}
    </DashboardShell>
  );
}
