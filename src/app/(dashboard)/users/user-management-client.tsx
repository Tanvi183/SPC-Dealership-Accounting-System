"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { Role } from "@prisma/client";
import {
  Building2,
  Check,
  Copy,
  KeyRound,
  Lock,
  Pencil,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
  X,
} from "lucide-react";
import {
  createUserAction,
  forcePasswordChangeAction,
  resetUserPasswordAction,
  restoreUserAction,
  softDeleteUserAction,
  toggleUserActiveAction,
  updateSettingsAction,
  updateUserAction,
  type ActionResponse,
} from "./actions";
import { formatDateTime } from "@/lib/format";
import { keepsAdminSetPassword } from "@/lib/permissions";

export interface UserRow {
  id: string;
  name: string;
  email: string;
  username: string | null;
  phone: string | null;
  role: Role;
  isActive: boolean;
  mustChangePassword: boolean;
  lockedUntil: string | null;
  lastLogin: string | null;
  deletedAt: string | null;
  createdAt: string;
}

export interface BusinessSettingsDto {
  businessName: string;
  address: string;
  phone: string;
  tagline: string;
  website: string;
  bankDetails: string;
  signatoryName: string;
  signatoryTitle: string;
  signatoryPhone: string;
  invoicePrefix: string;
  currency: "BDT" | "USD";
  language: "en";
  taxEnabled: boolean;
  taxRate: number;
}

function generateStrongTempPassword(): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "@#$%&*";
  const all = upper + lower + digits + symbols;
  const pick = (pool: string) => pool[Math.floor(Math.random() * pool.length)];

  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  for (let i = 0; i < 8; i++) {
    chars.push(pick(all));
  }
  return chars.sort(() => Math.random() - 0.5).join("");
}

export function UserManagementClient({
  users,
  currentUserId,
  settings,
}: {
  users: UserRow[];
  currentUserId: string;
  settings: BusinessSettingsDto;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "DISABLED" | "DELETED">("ALL");

  const [createTempPass, setCreateTempPass] = useState("");
  const [createRole, setCreateRole] = useState<Role>("MANAGER");
  const createKeeps = keepsAdminSetPassword(createRole);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Modals
  const [editTarget, setEditTarget] = useState<UserRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UserRow | null>(null);
  const [resetTarget, setResetTarget] = useState<UserRow | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [resetConfirm, setResetConfirm] = useState("");

  const [taxEnabled, setTaxEnabled] = useState(settings.taxEnabled);

  const filteredUsers = users.filter((u) => {
    if (statusFilter === "ACTIVE") return u.isActive && !u.deletedAt;
    if (statusFilter === "DISABLED") return !u.isActive && !u.deletedAt;
    if (statusFilter === "DELETED") return Boolean(u.deletedAt);
    return true;
  });

  async function runAction(
    fn: () => Promise<ActionResponse>,
    onSuccess: () => void,
    fallbackErr: string
  ) {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await fn();
      if (!res.ok) {
        if (res.code === "FORBIDDEN" && res.error?.toLowerCase().includes("disabled")) {
          router.push("/login?error=disabled");
          return;
        }
        setError(res.error ?? fallbackErr);
        return;
      }
      onSuccess();
      router.refresh();
    } catch {
      setError("Request failed. Please check your session or reload the page.");
    } finally {
      setBusy(false);
    }
  }

  async function copyToClipboard(text: string, key: string) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(key);
      setTimeout(() => setCopiedField(null), 2000);
    } catch {
      // Ignore clipboard failures
    }
  }

  async function handleCreateUser(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    const keeps = createKeeps;
    await runAction(
      () => createUserAction(fd),
      () => {
        form.reset();
        setCreateTempPass("");
        setCreateRole("MANAGER");
        setNotice(
          keeps
            ? "Shareholder created and logged in AuditLog. Give them this password: they sign in with it directly, no change needed."
            : "User created and logged in AuditLog. They must change their temporary password on first login."
        );
      },
      "Failed to create user."
    );
  }

  async function handleEditSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editTarget) return;
    const fd = new FormData(event.currentTarget);
    const name = editTarget.name;
    await runAction(
      () => updateUserAction(editTarget.id, fd),
      () => {
        setEditTarget(null);
        setNotice(`Updated user ${name} and logged change in AuditLog.`);
      },
      "Failed to update user."
    );
  }

  async function handleToggle(user: UserRow) {
    await runAction(
      () => toggleUserActiveAction(user.id),
      () =>
        setNotice(
          user.isActive
            ? `${user.name} has been disabled (history preserved) and logged in AuditLog.`
            : `${user.name} has been re-enabled and logged in AuditLog.`
        ),
      "Failed to update user status."
    );
  }

  async function handleConfirmSoftDelete() {
    if (!deleteTarget) return;
    const name = deleteTarget.name;
    await runAction(
      () => softDeleteUserAction(deleteTarget.id),
      () => {
        setDeleteTarget(null);
        setNotice(`${name} soft-deleted and logged in AuditLog.`);
      },
      "Failed to soft-delete user."
    );
  }

  async function handleRestoreUser(user: UserRow) {
    await runAction(
      () => restoreUserAction(user.id),
      () =>
        setNotice(
          `${user.name} has been restored in Disabled state. Review role/password and click Enable when ready.`
        ),
      "Failed to restore user."
    );
  }

  async function handleForcePasswordChange(user: UserRow) {
    await runAction(
      () => forcePasswordChangeAction(user.id),
      () => setNotice(`${user.name} will be forced to change their password on next login.`),
      "Failed to enforce password change."
    );
  }

  async function handleResetPasswordSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!resetTarget) return;

    if (resetPassword !== resetConfirm) {
      setError("Temporary password and confirmation do not match.");
      return;
    }

    const name = resetTarget.name;
    const keeps = keepsAdminSetPassword(resetTarget.role);
    await runAction(
      () => resetUserPasswordAction(resetTarget.id, resetPassword),
      () => {
        setResetTarget(null);
        setResetPassword("");
        setResetConfirm("");
        setNotice(
          keeps
            ? `Password reset for ${name}. Account unlocked and logged in AuditLog. They sign in with the new password directly.`
            : `Password reset for ${name}. Account unlocked, forced password change enabled, and logged in AuditLog.`
        );
      },
      "Password reset failed."
    );
  }

  async function handleSettingsSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    await runAction(
      () => updateSettingsAction(fd),
      () => setNotice("Business settings updated and logged in AuditLog."),
      "Failed to update settings."
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          {notice}
        </div>
      )}

      {/* Create User Form */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-2xs">
        <h2 className="mb-4 flex items-center gap-2 text-base font-semibold text-slate-900">
          <UserPlus className="h-4 w-4" />
          Create New User
        </h2>
        <form onSubmit={handleCreateUser} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Full Name *</label>
            <input name="name" required placeholder="e.g. Rahim Uddin" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Email *</label>
            <input name="email" type="email" required placeholder="rahim@spcdealer.local" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Username (optional)</label>
            <input name="username" placeholder="rahim" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Phone</label>
            <input name="phone" placeholder="+880 17..." className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Role *</label>
            <select name="role" value={createRole} onChange={(e) => setCreateRole(e.target.value as Role)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="MANAGER">Manager (Daily entry, needs approval)</option>
              <option value="SHAREHOLDER">Shareholder (Read-only partner)</option>
              <option value="ADMIN">Admin (Full control)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">{createKeeps ? "Password *" : "Temporary Password *"}</label>
            <div className="flex gap-1.5">
              <input
                name="temporaryPassword"
                type="text"
                required
                value={createTempPass}
                onChange={(e) => setCreateTempPass(e.target.value)}
                placeholder="Min 8 chars, Aa1..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
              />
              <button
                type="button"
                onClick={() => setCreateTempPass(generateStrongTempPassword())}
                title="Generate strong temporary password"
                className="inline-flex shrink-0 items-center rounded-lg border border-slate-300 px-2.5 text-slate-600 hover:bg-slate-50"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => copyToClipboard(createTempPass, "create")}
                disabled={!createTempPass}
                title="Copy temporary password"
                className="inline-flex shrink-0 items-center rounded-lg border border-slate-300 px-2.5 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
              >
                {copiedField === "create" ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
              </button>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              {createKeeps
                ? "The shareholder signs in with this password directly. To change it later, they ask the Admin (Reset Password)."
                : "User will be forced to change this on first login."}
            </p>
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60">
              {busy ? "Saving..." : "Create User Account"}
            </button>
          </div>
        </form>
      </div>

      {/* Filter Bar & Users Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
          <p className="text-sm font-semibold text-slate-900">
            Accounts ({filteredUsers.length} of {users.length})
          </p>
          <div className="flex gap-1">
            {(["ALL", "ACTIVE", "DISABLED", "DELETED"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                  statusFilter === tab ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {tab === "ALL" ? "All" : tab === "ACTIVE" ? "Active" : tab === "DISABLED" ? "Disabled" : "Deleted"}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">User</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Last Login</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-sm text-slate-500">
                    No user accounts found.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => {
                  const isLocked = Boolean(u.lockedUntil && new Date(u.lockedUntil) > new Date());
                  const isDeleted = Boolean(u.deletedAt);
                  return (
                    <tr key={u.id}>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900">{u.name}</p>
                        <p className="text-xs text-slate-500">
                          {u.email}
                          {u.username ? ` (@${u.username})` : ""}
                          {u.phone ? ` • ${u.phone}` : ""}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-800">
                          {u.role}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isDeleted ? (
                            <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-700">
                              Soft-Deleted
                            </span>
                          ) : (
                            <span
                              className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                                u.isActive ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
                              }`}
                            >
                              {u.isActive ? "Active" : "Disabled"}
                            </span>
                          )}
                          {!isDeleted && u.mustChangePassword && (
                            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
                              Force password change
                            </span>
                          )}
                          {!isDeleted && isLocked && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-xs font-medium text-rose-800">
                              <Lock className="h-3 w-3" />
                              Locked
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">{formatDateTime(u.lastLogin)}</td>
                      <td className="px-4 py-3 text-right">
                        {isDeleted ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleRestoreUser(u)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Restore Account
                          </button>
                        ) : (
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setError(null);
                                setEditTarget(u);
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Edit
                            </button>

                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setError(null);
                                setResetTarget(u);
                                setResetPassword("");
                                setResetConfirm("");
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <KeyRound className="h-3.5 w-3.5" />
                              Reset Password
                            </button>

                            {!u.mustChangePassword && u.isActive && u.id !== currentUserId && !keepsAdminSetPassword(u.role) && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleForcePasswordChange(u)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-50"
                              >
                                Force Change
                              </button>
                            )}

                            {u.id !== currentUserId && (
                              <>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleToggle(u)}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  {u.isActive ? (
                                    <>
                                      <UserX className="h-3.5 w-3.5 text-amber-600" />
                                      Disable
                                    </>
                                  ) : (
                                    <>
                                      <UserCheck className="h-3.5 w-3.5 text-emerald-600" />
                                      Enable
                                    </>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    setError(null);
                                    setDeleteTarget(u);
                                  }}
                                  title="Soft-delete user"
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  Delete
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Business Settings Card (H4 / N6) */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-2xs">
        <h2 className="mb-4 flex items-center gap-2 text-base font-semibold text-slate-900">
          <Building2 className="h-4 w-4" />
          Dealership Settings
        </h2>
        <form onSubmit={handleSettingsSubmit} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Business Name *</label>
            <input name="businessName" required defaultValue={settings.businessName} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Phone</label>
            <input name="phone" defaultValue={settings.phone} placeholder="+880 17..." className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Invoice Prefix *</label>
            <input name="invoicePrefix" required defaultValue={settings.invoicePrefix} className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm" />
            <p className="mt-1 text-xs text-slate-500">
              New invoices: <span className="font-mono">{settings.invoicePrefix}-{new Date().getFullYear()}-000001</span>. Issued invoices keep their number.
            </p>
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <label className="mb-1 block text-xs font-medium text-slate-700">Business Address</label>
            <input name="address" defaultValue={settings.address} placeholder="Showroom & warehouse address" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Currency</label>
            <select name="currency" defaultValue={settings.currency} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="BDT">BDT (৳)</option>
              <option value="USD">USD ($)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Language</label>
            <input type="hidden" name="language" value="en" />
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">
              English (Bangla UI planned in Phase 4)
            </div>
          </div>
          <div className="flex items-end gap-3">
            <label className="flex items-center gap-2 pb-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                name="taxEnabled"
                checked={taxEnabled}
                onChange={(e) => setTaxEnabled(e.target.checked)}
              />
              Enable VAT / Tax (Phase 2)
            </label>
            {taxEnabled && (
              <div className="flex-1">
                <label className="mb-1 block text-xs font-medium text-slate-700">Tax Rate (%)</label>
                <input
                  name="taxRate"
                  type="number"
                  step="0.01"
                  min="0"
                  max="100"
                  defaultValue={settings.taxRate}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            )}
          </div>
          <div className="sm:col-span-2 lg:col-span-3 mt-2 border-t border-slate-100 pt-4">
            <p className="text-sm font-semibold text-slate-800">Printed on invoices</p>
            <p className="text-xs text-slate-500">Letterhead, bank details and the signature block of every invoice.</p>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Tagline</label>
            <input name="tagline" defaultValue={settings.tagline} placeholder="Delivering Quality, Ensuring Satisfaction" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Website</label>
            <input name="website" defaultValue={settings.website} placeholder="www.example.com" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div className="lg:row-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-700">Bank details</label>
            <textarea name="bankDetails" rows={4} defaultValue={settings.bankDetails} placeholder={"Bank name\nAccount name\nAccount no.\nBranch"} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Signed by (name)</label>
            <input name="signatoryName" defaultValue={settings.signatoryName} placeholder="Full name" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Title</label>
            <input name="signatoryTitle" defaultValue={settings.signatoryTitle} placeholder="Project Manager" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Signatory phone</label>
            <input name="signatoryPhone" defaultValue={settings.signatoryPhone} placeholder="01XXXXXXXXX" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60">
              {busy ? "Saving..." : "Save Dealership Settings"}
            </button>
          </div>
        </form>
      </div>

      {/* Edit User Modal (H3) */}
      {editTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">Edit User</h3>
                <p className="text-xs text-slate-500">{editTarget.email}</p>
              </div>
              <button type="button" onClick={() => setEditTarget(null)} className="rounded-lg p-1 text-slate-500 hover:bg-slate-100" aria-label="Close edit modal">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleEditSubmit} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Full Name *</label>
                <input name="name" required defaultValue={editTarget.name} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Username</label>
                <input name="username" defaultValue={editTarget.username ?? ""} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Phone</label>
                <input name="phone" defaultValue={editTarget.phone ?? ""} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Role *</label>
                <select name="role" defaultValue={editTarget.role} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
                  <option value="MANAGER">Manager</option>
                  <option value="SHAREHOLDER">Shareholder</option>
                  <option value="ADMIN">Admin</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditTarget(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700">
                  Cancel
                </button>
                <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60">
                  {busy ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Soft-Delete User Modal (N13) */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Soft-Delete User</h3>
              <button type="button" onClick={() => setDeleteTarget(null)} className="rounded-lg p-1 text-slate-500 hover:bg-slate-100" aria-label="Close modal">
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-sm text-slate-600">
              Are you sure you want to soft-delete <strong>{deleteTarget.name}</strong> ({deleteTarget.email})?
              They will not be able to sign in unless restored from the Deleted tab, while all historical audit
              and ledger records remain intact.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setDeleteTarget(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700">
                Cancel
              </button>
              <button type="button" disabled={busy} onClick={handleConfirmSoftDelete} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60">
                {busy ? "Deleting..." : "Confirm Soft-Delete"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">Reset Password</h3>
                <p className="text-xs text-slate-500">
                  {resetTarget.name} ({resetTarget.email})
                </p>
              </div>
              <button type="button" onClick={() => setResetTarget(null)} className="rounded-lg p-1 text-slate-500 hover:bg-slate-100" aria-label="Close modal">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleResetPasswordSubmit} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">{keepsAdminSetPassword(resetTarget.role) ? "New Password *" : "New Temporary Password *"}</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    required
                    value={resetPassword}
                    onChange={(e) => setResetPassword(e.target.value)}
                    placeholder="8+ chars, uppercase, lowercase, number"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const generated = generateStrongTempPassword();
                      setResetPassword(generated);
                      setResetConfirm(generated);
                    }}
                    title="Generate strong temporary password"
                    className="inline-flex shrink-0 items-center rounded-lg border border-slate-300 px-2.5 text-slate-600 hover:bg-slate-50"
                  >
                    <RefreshCw className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(resetPassword, "reset")}
                    disabled={!resetPassword}
                    title="Copy password"
                    className="inline-flex shrink-0 items-center rounded-lg border border-slate-300 px-2.5 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                  >
                    {copiedField === "reset" ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">{keepsAdminSetPassword(resetTarget.role) ? "Confirm New Password *" : "Confirm Temporary Password *"}</label>
                <input
                  type="text"
                  required
                  value={resetConfirm}
                  onChange={(e) => setResetConfirm(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                />
              </div>

              <p className="rounded-lg bg-amber-50 p-2.5 text-xs text-amber-900">
                {keepsAdminSetPassword(resetTarget.role)
                  ? "This will unlock any login lockout, sign the shareholder out everywhere, and log the reset in the Audit Log. They sign in with this new password directly: no change needed."
                  : "This will unlock any login lockout, force the user to choose a new password at next login, and log the reset in the Audit Log."}
              </p>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setResetTarget(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
                  Cancel
                </button>
                <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60">
                  {busy ? "Resetting..." : "Confirm Password Reset"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
