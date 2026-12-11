import type { Role } from "@prisma/client";
import { PARTNERS_PAGE } from "@/lib/features";

export type Permission =
  | "users:manage"
  | "catalog:view"
  | "catalog:manage"
  // Purchase prices, unit cost, stock value and profit (docs/BUILD_PLAN.md: Admin + Shareholder).
  | "catalog:view_cost"
  | "entries:create"
  // Suppliers, customers (edit/archive) and expense categories.
  | "parties:manage"
  // Add customers while entering a sale (Managers too, System Design 7).
  | "customers:create"
  | "entries:auto_approve"
  | "entries:approve"
  | "entries:edit_approved"
  // Forgive part of a customer's due when they pay (Admin only).
  | "payments:give_discount"
  | "entries:request_change"
  | "dashboard:view"
  | "history:view_all"
  | "history:view_own"
  | "partners:view"
  | "partners:manage"
  | "audit:view"
  | "period:lock"
  | "reports:export_full"
  | "reports:export_limited"
  | "settings:manage"
  | "sync:manage";

const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  ADMIN: new Set<Permission>([
    "users:manage",
    "catalog:view",
    "catalog:manage",
    "catalog:view_cost",
    "entries:create",
    "parties:manage",
    "customers:create",
    "entries:auto_approve",
    "entries:approve",
    "entries:edit_approved",
    "payments:give_discount",
    "entries:request_change",
    "dashboard:view",
    "history:view_all",
    "history:view_own",
    "partners:view",
    "partners:manage",
    "audit:view",
    "period:lock",
    "reports:export_full",
    "reports:export_limited",
    "settings:manage",
    "sync:manage",
  ]),
  MANAGER: new Set<Permission>([
    "catalog:view",
    "entries:create",
    "customers:create",
    "entries:request_change",
    "dashboard:view",
    "history:view_own",
    "reports:export_limited",
  ]),
  SHAREHOLDER: new Set<Permission>([
    "catalog:view",
    "catalog:view_cost",
    "dashboard:view",
    "history:view_all",
    "partners:view",
    "reports:export_full",
  ]),
};

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

export function assertPermission(role: Role | undefined | null, permission: Permission): void {
  if (!role || !hasPermission(role, permission)) {
    throw new AuthorizationError(`Forbidden: missing permission "${permission}"`);
  }
}

export function getInitialEntryStatus(role: Role): "APPROVED" | "PENDING" {
  return hasPermission(role, "entries:auto_approve") ? "APPROVED" : "PENDING";
}

export class AuthorizationError extends Error {
  readonly statusCode = 403;
  constructor(message: string) {
    super(message);
    this.name = "AuthorizationError";
  }
}

export interface NavItemConfig {
  href: string;
  label: string;
  icon: string;
  roles: Role[];
  managerLabel?: string;
}

/**
 * Navigation visibility directly mirrors Section 7 of the System Design.
 */
export const DASHBOARD_NAV_ITEMS: NavItemConfig[] = [
  { href: "/dashboard", label: "Dashboard", icon: "LayoutDashboard", roles: ["ADMIN", "MANAGER", "SHAREHOLDER"] },
  { href: "/products", label: "Products", icon: "Package", roles: ["ADMIN", "MANAGER", "SHAREHOLDER"] },
  { href: "/stock-in", label: "Stock In", icon: "ArrowDownToLine", roles: ["ADMIN", "MANAGER", "SHAREHOLDER"] },
  { href: "/sales", label: "Sales & Invoices", icon: "Receipt", roles: ["ADMIN", "MANAGER", "SHAREHOLDER"] },
  { href: "/discounts", label: "Discounts", icon: "BadgePercent", roles: ["ADMIN", "MANAGER", "SHAREHOLDER"] },
  { href: "/customers", label: "Customers & Dues", icon: "Users", roles: ["ADMIN", "MANAGER", "SHAREHOLDER"] },
  { href: "/returns", label: "Returns", icon: "RotateCcw", roles: ["ADMIN", "MANAGER", "SHAREHOLDER"] },
  { href: "/stock-adjustments", label: "Adjustments", icon: "SlidersHorizontal", roles: ["ADMIN", "MANAGER", "SHAREHOLDER"] },
  { href: "/money", label: "Investment & Money", icon: "PiggyBank", roles: ["ADMIN", "SHAREHOLDER"] },
  { href: "/payments", label: "Payments", icon: "Banknote", roles: ["ADMIN", "MANAGER", "SHAREHOLDER"] },
  { href: "/stock", label: "Stock & Ledger", icon: "Warehouse", roles: ["ADMIN", "MANAGER", "SHAREHOLDER"] },
  { href: "/expenses", label: "Expenses", icon: "Wallet", roles: ["ADMIN", "MANAGER", "SHAREHOLDER"] },
  { href: "/company", label: "Company Account", icon: "Building2", roles: ["ADMIN", "MANAGER", "SHAREHOLDER"] },
  { href: "/partners", label: "Partners & Profit", icon: "Handshake", roles: ["ADMIN", "SHAREHOLDER"] },
  {
    href: "/approvals",
    label: "Pending Approvals",
    managerLabel: "My Submissions",
    icon: "CheckCircle2",
    roles: ["ADMIN", "MANAGER"],
  },
  { href: "/reports", label: "Reports & Export", icon: "BarChart3", roles: ["ADMIN", "MANAGER", "SHAREHOLDER"] },
  { href: "/month-closing", label: "Month Closing", icon: "CalendarCheck", roles: ["ADMIN"] },
  { href: "/sync", label: "Sheets Backup", icon: "RefreshCw", roles: ["ADMIN"] },
  { href: "/audit-log", label: "Audit Log", icon: "ShieldCheck", roles: ["ADMIN"] },
  { href: "/users", label: "Users & Settings", icon: "Settings", roles: ["ADMIN"] },
];

/**
 * Where a user lands after signing in: the dashboard, for every role. Stock Lookup is the public
 * home page ("/"), outside the sign-in. Kept as a function so the landing page can differ by role.
 */
export function homePathFor(_role?: Role | null): string {
  return "/dashboard";
}

/**
 * Shareholders keep the password the Admin sets for them: no forced change at first sign-in or
 * after a reset. To change it they ask the Admin. Managers and Admins still choose their own.
 */
export function keepsAdminSetPassword(role: Role): boolean {
  return role === "SHAREHOLDER";
}

export function getNavItemsForRole(role: Role): Array<{ href: string; label: string; icon: string }> {
  return DASHBOARD_NAV_ITEMS.filter((item) => item.roles.includes(role) && (PARTNERS_PAGE || item.href !== "/partners")).map((item) => ({
    href: item.href,
    label: role === "MANAGER" && item.managerLabel ? item.managerLabel : item.label,
    icon: item.icon,
  }));
}

/**
 * Canonical role-to-route policy matrix.
 * Runtime enforcement runs on the server against live DB user state via
 * requirePagePermission / requirePageRole in src/lib/auth-guards.ts.
 */
export function canAccessRoute(role: Role, pathname: string): boolean {
  if (pathname === "/dashboard" || pathname === "/change-password") {
    return true;
  }

  const matched = DASHBOARD_NAV_ITEMS.find(
    (item) => pathname === item.href || pathname.startsWith(`${item.href}/`)
  );

  if (!matched) {
    // Unknown protected paths are allowed through only for Next.js 404 handling,
    // except explicit registration paths which are always blocked.
    if (pathname.startsWith("/register") || pathname.startsWith("/signup")) {
      return false;
    }
    return true;
  }

  return matched.roles.includes(role);
}
