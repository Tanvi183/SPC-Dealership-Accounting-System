import { describe, expect, it } from "vitest";
import {
  homePathFor,
  AuthorizationError,
  assertPermission,
  canAccessRoute,
  getInitialEntryStatus,
  getNavItemsForRole,
  hasPermission,
  keepsAdminSetPassword,
} from "./permissions";

describe("payments:give_discount", () => {
  it("is Admin only", () => {
    expect(hasPermission("ADMIN", "payments:give_discount")).toBe(true);
    expect(hasPermission("MANAGER", "payments:give_discount")).toBe(false);
    expect(hasPermission("SHAREHOLDER", "payments:give_discount")).toBe(false);
  });
});

describe("keepsAdminSetPassword", () => {
  it("lets only shareholders sign in with the Admin-set password", () => {
    expect(keepsAdminSetPassword("SHAREHOLDER")).toBe(true);
    expect(keepsAdminSetPassword("MANAGER")).toBe(false);
    expect(keepsAdminSetPassword("ADMIN")).toBe(false);
  });
});

describe("RBAC permissions matrix (Section 2 & 7)", () => {
  it("grants Admin full control and auto-approval", () => {
    expect(hasPermission("ADMIN", "users:manage")).toBe(true);
    expect(hasPermission("ADMIN", "entries:approve")).toBe(true);
    expect(hasPermission("ADMIN", "audit:view")).toBe(true);
    expect(hasPermission("ADMIN", "period:lock")).toBe(true);
    expect(hasPermission("ADMIN", "partners:manage")).toBe(true);
    expect(getInitialEntryStatus("ADMIN")).toBe("APPROVED");
  });

  it("blocks Manager from approvals, users, partners, audit log, and period locks", () => {
    expect(hasPermission("MANAGER", "entries:create")).toBe(true);
    expect(hasPermission("MANAGER", "entries:request_change")).toBe(true);
    expect(getInitialEntryStatus("MANAGER")).toBe("PENDING");

    expect(hasPermission("MANAGER", "entries:approve")).toBe(false);
    expect(hasPermission("MANAGER", "entries:auto_approve")).toBe(false);
    expect(hasPermission("MANAGER", "users:manage")).toBe(false);
    expect(hasPermission("MANAGER", "partners:view")).toBe(false);
    expect(hasPermission("MANAGER", "audit:view")).toBe(false);
    expect(hasPermission("MANAGER", "period:lock")).toBe(false);

    expect(() => assertPermission("MANAGER", "entries:approve")).toThrow(AuthorizationError);
  });

  it("enforces strict read-only permissions for Shareholder", () => {
    expect(hasPermission("SHAREHOLDER", "dashboard:view")).toBe(true);
    expect(hasPermission("SHAREHOLDER", "history:view_all")).toBe(true);
    expect(hasPermission("SHAREHOLDER", "partners:view")).toBe(true);
    expect(hasPermission("SHAREHOLDER", "reports:export_full")).toBe(true);

    expect(hasPermission("SHAREHOLDER", "entries:create")).toBe(false);
    expect(hasPermission("SHAREHOLDER", "entries:approve")).toBe(false);
    expect(hasPermission("SHAREHOLDER", "catalog:manage")).toBe(false);
    expect(hasPermission("SHAREHOLDER", "users:manage")).toBe(false);
    expect(hasPermission("SHAREHOLDER", "audit:view")).toBe(false);

    expect(() => assertPermission("SHAREHOLDER", "entries:create")).toThrow(AuthorizationError);
  });

  it("lands every role on the dashboard; Stock Lookup is the public home page, not a menu item", () => {
    for (const role of ["ADMIN", "MANAGER", "SHAREHOLDER"] as const) {
      expect(homePathFor(role)).toBe("/dashboard");
      expect(canAccessRoute(role, "/dashboard")).toBe(true);
      expect(getNavItemsForRole(role).map((i) => i.href)).not.toContain("/stock-lookup");
    }
  });

  it("hides restricted navigation items by role", () => {
    const managerHrefs = getNavItemsForRole("MANAGER").map((i) => i.href);
    expect(managerHrefs).not.toContain("/partners");
    expect(managerHrefs).not.toContain("/audit-log");
    expect(managerHrefs).not.toContain("/users");
    expect(getNavItemsForRole("MANAGER").find((i) => i.href === "/approvals")?.label).toBe("My Submissions");

    const shareholderHrefs = getNavItemsForRole("SHAREHOLDER").map((i) => i.href);
    // Partners & Profit is switched off (features.ts); Investment & Money replaces it.
    expect(shareholderHrefs).not.toContain("/partners");
    expect(shareholderHrefs).toContain("/money");
    expect(managerHrefs).not.toContain("/money");
    expect(canAccessRoute("MANAGER", "/money")).toBe(false);
    expect(canAccessRoute("SHAREHOLDER", "/money")).toBe(true);
    // Viewing needs cost access (Admin + Shareholder); adding or deleting is Admin only.
    expect(hasPermission("MANAGER", "catalog:view_cost")).toBe(false);
    expect(hasPermission("SHAREHOLDER", "catalog:view_cost")).toBe(true);
    expect(hasPermission("SHAREHOLDER", "partners:manage")).toBe(false);
    expect(hasPermission("ADMIN", "partners:manage")).toBe(true);
    expect(shareholderHrefs).not.toContain("/approvals");
    expect(shareholderHrefs).not.toContain("/audit-log");
    expect(shareholderHrefs).not.toContain("/users");
  });

  it("enforces route access rules for every role and blocks public registration paths", () => {
    // Admin can access all operational & governance routes
    expect(canAccessRoute("ADMIN", "/dashboard")).toBe(true);
    expect(canAccessRoute("ADMIN", "/users")).toBe(true);
    expect(canAccessRoute("ADMIN", "/audit-log")).toBe(true);
    expect(canAccessRoute("ADMIN", "/partners")).toBe(true);
    expect(canAccessRoute("ADMIN", "/approvals")).toBe(true);

    // Manager is blocked from admin-only and partner routes
    expect(canAccessRoute("MANAGER", "/dashboard")).toBe(true);
    expect(canAccessRoute("MANAGER", "/approvals")).toBe(true);
    expect(canAccessRoute("MANAGER", "/users")).toBe(false);
    expect(canAccessRoute("MANAGER", "/audit-log")).toBe(false);
    expect(canAccessRoute("MANAGER", "/partners")).toBe(false);

    // Shareholder can view dashboard & partners, but is blocked from approvals, users, and audit-log
    expect(canAccessRoute("SHAREHOLDER", "/dashboard")).toBe(true);
    expect(canAccessRoute("SHAREHOLDER", "/partners")).toBe(true);
    expect(canAccessRoute("SHAREHOLDER", "/approvals")).toBe(false);
    expect(canAccessRoute("SHAREHOLDER", "/users")).toBe(false);
    expect(canAccessRoute("SHAREHOLDER", "/audit-log")).toBe(false);

    // Registration paths are always blocked
    expect(canAccessRoute("ADMIN", "/register")).toBe(false);
    expect(canAccessRoute("MANAGER", "/signup")).toBe(false);
  });
});
