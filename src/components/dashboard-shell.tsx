"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import type { Role } from "@prisma/client";
import {
  ArrowDownToLine,
  Banknote,
  CalendarCheck,
  RefreshCw,
  SlidersHorizontal,
  BarChart3,
  Building2,
  CheckCircle2,
  Eye,
  Handshake,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  PackageSearch,
  Receipt,
  RotateCcw,
  Settings,
  ShieldCheck,
  Truck,
  Users,
  Wallet,
  Warehouse,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  Banknote,
  CalendarCheck,
  RefreshCw,
  SlidersHorizontal,
  LayoutDashboard,
  Package,
  PackageSearch,
  ArrowDownToLine,
  Receipt,
  Users,
  RotateCcw,
  Warehouse,
  Wallet,
  Truck,
  Handshake,
  CheckCircle2,
  BarChart3,
  ShieldCheck,
  Settings,
};

interface NavItem {
  href: string;
  label: string;
  icon: string;
}

interface DashboardShellProps {
  user: {
    name: string;
    email: string;
    role: Role;
  };
  navItems: NavItem[];
  pendingCount: number;
  businessName: string;
  children: React.ReactNode;
}

const ROLE_LABEL: Record<Role, string> = {
  ADMIN: "Admin",
  MANAGER: "Manager",
  SHAREHOLDER: "Partner",
};

const ROLE_BADGE_STYLES: Record<Role, string> = {
  ADMIN: "bg-slate-900 text-white",
  MANAGER: "bg-emerald-100 text-emerald-800",
  SHAREHOLDER: "bg-sky-100 text-sky-800",
};

/** Sidebar sections, in display order. Items not listed here fall into "More". */
const NAV_GROUPS: Array<{ label: string | null; hrefs: string[] }> = [
  { label: null, hrefs: ["/stock-lookup", "/dashboard"] },
  { label: "Catalog & stock", hrefs: ["/products", "/stock-in", "/stock", "/stock-adjustments", "/returns"] },
  { label: "Sales & money", hrefs: ["/sales", "/customers", "/payments", "/suppliers", "/expenses", "/partners"] },
  { label: "Control", hrefs: ["/approvals", "/reports", "/month-closing", "/audit-log", "/sync", "/users"] },
];

/** Modules whose screens are not built yet; shown with a small "Soon" tag. */
const NOT_BUILT_YET = new Set<string>([]);

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "?";
  const last = parts.length > 1 ? parts[parts.length - 1]![0] : "";
  return (first + last).toUpperCase();
}

export function DashboardShell({
  user,
  navItems,
  pendingCount,
  businessName,
  children,
}: DashboardShellProps) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  // Close the drawer on Escape, and stop the page behind it from scrolling while it is open.
  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [mobileOpen]);

  const byHref = new Map(navItems.map((item) => [item.href, item]));
  const placed = new Set<string>();
  const groups = NAV_GROUPS.map((group) => {
    const items = group.hrefs.flatMap((href) => {
      const item = byHref.get(href);
      if (!item) return [];
      placed.add(href);
      return [item];
    });
    return { label: group.label, items };
  }).filter((g) => g.items.length > 0);
  const leftovers = navItems.filter((item) => !placed.has(item.href));
  if (leftovers.length > 0) groups.push({ label: "More", items: leftovers });

  const sidebarContent = (
    <div className="flex h-full flex-col bg-white">
      <div className="flex items-center justify-between px-5 pb-3 pt-5">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-indigo-700 text-white shadow-md shadow-indigo-900/20">
            <Building2 className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold leading-tight text-slate-900">{businessName}</p>
            <p className="text-xs text-slate-500">Accounting &amp; Stock</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 lg:hidden"
          aria-label="Close navigation"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav aria-label="Main" className="scroll-subtle flex-1 overflow-y-auto px-3 pb-4 pt-2">
        {groups.map((group, index) => (
          <div key={group.label ?? "top"} className={cn(index > 0 && "mt-5")}>
            {group.label && (
              <p className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {group.label}
              </p>
            )}
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = ICON_MAP[item.icon] ?? LayoutDashboard;
                const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`);
                const showBadge = item.href === "/approvals" && pendingCount > 0;
                const soon = NOT_BUILT_YET.has(item.href);

                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={() => setMobileOpen(false)}
                      aria-current={isActive ? "page" : undefined}
                      className={cn(
                        "group relative flex items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                        isActive
                          ? "bg-indigo-50 text-indigo-700"
                          : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                      )}
                    >
                      {isActive && (
                        <span
                          aria-hidden="true"
                          className="absolute inset-y-1.5 left-0 w-[3px] rounded-full bg-indigo-600"
                        />
                      )}
                      <span className="flex min-w-0 items-center gap-3">
                        <Icon
                          className={cn(
                            "h-[18px] w-[18px] shrink-0 transition-colors",
                            isActive ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-600"
                          )}
                        />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {showBadge && (
                        <span className="ml-2 inline-flex min-w-5 items-center justify-center rounded-full bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-900">
                          {pendingCount}
                        </span>
                      )}
                      {soon && !showBadge && (
                        <span className="ml-2 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                          Soon
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t border-slate-200 p-3">
        <div className="flex items-center gap-3 rounded-lg px-2 py-2">
          <span
            aria-hidden="true"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-semibold text-white"
          >
            {initialsOf(user.name)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-slate-900">{user.name}</p>
            <p className="truncate text-xs text-slate-500">{user.email}</p>
          </div>
          <span
            className={cn(
              "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold",
              ROLE_BADGE_STYLES[user.role]
            )}
          >
            {ROLE_LABEL[user.role]}
          </span>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Link
            href="/change-password"
            onClick={() => setMobileOpen(false)}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-50 hover:text-slate-900"
          >
            <KeyRound className="h-3.5 w-3.5" />
            Password
          </Link>
          <button
            type="button"
            onClick={() => signOut({ callbackUrl: "/login" })}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition hover:border-red-200 hover:bg-red-50 hover:text-red-700"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-slate-50 print:bg-white">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-slate-900 focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Skip to content
      </a>

      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-slate-200 lg:block print:hidden">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-[2px] animate-in fade-in duration-150"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full w-72 max-w-[85vw] shadow-2xl animate-in slide-in-from-left duration-200">
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 print:hidden items-center justify-between border-b border-slate-200 bg-white/90 px-4 backdrop-blur-md lg:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="-ml-1.5 rounded-lg p-2 text-slate-600 transition hover:bg-slate-100 lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="truncate text-sm font-semibold text-slate-900 lg:hidden">{businessName}</span>
          </div>

          <div className="flex items-center gap-3">
            {user.role === "SHAREHOLDER" && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-3 py-1 text-xs font-medium text-sky-700 ring-1 ring-inset ring-sky-100">
                <Eye className="h-3.5 w-3.5" />
                Read-only partner view
              </span>
            )}
            {user.role === "MANAGER" && (
              <span className="hidden items-center rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-100 sm:inline-flex">
                Entries need Admin approval
              </span>
            )}
            {user.role === "ADMIN" && pendingCount > 0 && (
              <Link
                href="/approvals"
                className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900 ring-1 ring-inset ring-amber-200 transition hover:bg-amber-100"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {pendingCount} pending approval{pendingCount === 1 ? "" : "s"}
              </Link>
            )}
          </div>
        </header>

        <main id="main" className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6 lg:p-8 print:max-w-none print:p-0">
          {children}
        </main>
      </div>
    </div>
  );
}
