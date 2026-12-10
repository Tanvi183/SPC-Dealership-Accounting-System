"use server";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import type { Prisma } from "@prisma/client";
import { UserFacingError } from "@/lib/errors";
import { handleActionError, requirePermission } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import {
  createUserSchema,
  passwordPolicySchema,
  updateSettingsSchema,
  updateUserSchema,
} from "@/lib/validators";
import { getRequestIp } from "@/lib/audit";
import { keepsAdminSetPassword } from "@/lib/permissions";

export interface ActionResponse {
  ok: boolean;
  error?: string;
  code?: "FORBIDDEN";
}

/**
 * Refuses when no other active Admin would remain. Runs inside the change's transaction under one
 * advisory lock, so two Admins disabling each other at the same moment cannot both succeed.
 */
async function assertAnotherActiveAdmin(tx: Prisma.TransactionClient, userId: string, message: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('users:admin-guard'))`;
  const others = await tx.user.count({
    where: { role: "ADMIN", isActive: true, deletedAt: null, id: { not: userId } },
  });
  if (others < 1) throw new UserFacingError(message);
}

export async function createUserAction(formData: FormData): Promise<ActionResponse> {
  try {
    const session = await requirePermission("users:manage");

    const parsed = createUserSchema.safeParse({
      name: formData.get("name"),
      email: formData.get("email"),
      username: formData.get("username") || "",
      phone: formData.get("phone") || "",
      role: formData.get("role"),
      temporaryPassword: formData.get("temporaryPassword"),
    });

    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid user details" };
    }

    const { name, email, username, phone, role, temporaryPassword } = parsed.data;

    const existing = await prisma.user.findFirst({
      where: {
        OR: [{ email }, ...(username ? [{ username }] : [])],
      },
    });

    if (existing) {
      return {
        ok: false,
        error: existing.deletedAt
          ? "A soft-deleted user already uses this email or username. Restore that account from the Deleted tab instead."
          : "A user with this email or username already exists.",
      };
    }

    const passwordHash = await bcrypt.hash(temporaryPassword, 12);
    const ip = await getRequestIp();

    await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          name,
          email,
          username: username || null,
          phone: phone || null,
          role,
          passwordHash,
          isActive: true,
          mustChangePassword: !keepsAdminSetPassword(role),
        },
      });

      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: "USER_CREATED",
          entity: "User",
          entityId: created.id,
          after: {
            name: created.name,
            email: created.email,
            username: created.username,
            phone: created.phone,
            role: created.role,
            isActive: created.isActive,
            mustChangePassword: created.mustChangePassword,
          },
          ip,
        },
      });
    });

    revalidatePath("/users");
    revalidatePath("/audit-log");
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Failed to create user.");
  }
}

export async function updateUserAction(userId: string, formData: FormData): Promise<ActionResponse> {
  try {
    const session = await requirePermission("users:manage");

    const parsed = updateUserSchema.safeParse({
      name: formData.get("name"),
      username: formData.get("username") || "",
      phone: formData.get("phone") || "",
      role: formData.get("role"),
    });

    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid user details" };
    }

    const existing = await prisma.user.findUnique({ where: { id: userId } });
    if (!existing || existing.deletedAt !== null) {
      return { ok: false, error: "User not found or has been deleted." };
    }

    const { name, username, phone, role } = parsed.data;

    if (userId === session.user.id && role !== "ADMIN") {
      return { ok: false, error: "You cannot demote your own active Admin account." };
    }

    if (username) {
      const duplicate = await prisma.user.findFirst({
        where: { username, id: { not: userId } },
      });
      if (duplicate) {
        return { ok: false, error: `Username "@${username}" is already taken.` };
      }
    }

    const ip = await getRequestIp();

    await prisma.$transaction(async (tx) => {
      if (existing.role === "ADMIN" && role !== "ADMIN") {
        await assertAnotherActiveAdmin(tx, userId, "At least one active Admin account must remain.");
      }

      const updated = await tx.user.update({
        where: { id: userId },
        data: {
          name,
          username: username || null,
          phone: phone || null,
          role,
          // A role change signs the user out everywhere so the new permissions apply at once.
          ...(role !== existing.role ? { sessionVersion: { increment: 1 } } : {}),
        },
      });

      // Only Shareholder logins may be linked to a partner; release the link on a role change.
      const unlinked =
        existing.role === "SHAREHOLDER" && role !== "SHAREHOLDER"
          ? await tx.partner.updateMany({ where: { userId }, data: { userId: null } })
          : { count: 0 };

      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: "USER_UPDATED",
          entity: "User",
          entityId: userId,
          before: {
            name: existing.name,
            username: existing.username,
            phone: existing.phone,
            role: existing.role,
          },
          after: {
            name: updated.name,
            username: updated.username,
            phone: updated.phone,
            role: updated.role,
            ...(unlinked.count ? { partnerLinkRemoved: true } : {}),
          },
          ip,
        },
      });
    });

    revalidatePath("/users");
    revalidatePath("/audit-log");
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Failed to update user.");
  }
}

export async function toggleUserActiveAction(userId: string): Promise<ActionResponse> {
  try {
    const session = await requirePermission("users:manage");

    if (userId === session.user.id) {
      return { ok: false, error: "You cannot disable your own active admin account." };
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      return { ok: false, error: "User not found." };
    }

    if (user.deletedAt !== null) {
      return { ok: false, error: "Deleted users must be restored before enabling." };
    }

    const nextActive = !user.isActive;

    const ip = await getRequestIp();

    await prisma.$transaction(async (tx) => {
      if (!nextActive && user.role === "ADMIN") {
        await assertAnotherActiveAdmin(tx, userId, "Cannot disable the last remaining active Admin.");
      }

      const updated = await tx.user.update({
        where: { id: userId },
        data: nextActive ? { isActive: true } : { isActive: false, sessionVersion: { increment: 1 } },
      });

      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: updated.isActive ? "USER_ENABLED" : "USER_DISABLED",
          entity: "User",
          entityId: user.id,
          before: { isActive: user.isActive },
          after: { isActive: updated.isActive },
          ip,
        },
      });
    });

    revalidatePath("/users");
    revalidatePath("/audit-log");
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Failed to update user status.");
  }
}

export async function softDeleteUserAction(userId: string): Promise<ActionResponse> {
  try {
    const session = await requirePermission("users:manage");

    if (userId === session.user.id) {
      return { ok: false, error: "You cannot soft-delete your own active admin account." };
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.deletedAt !== null) {
      return { ok: false, error: "User not found or already deleted." };
    }

    const now = new Date();
    const ip = await getRequestIp();

    await prisma.$transaction(async (tx) => {
      if (user.role === "ADMIN") {
        await assertAnotherActiveAdmin(tx, userId, "Cannot delete the last remaining active Admin.");
      }

      await tx.user.update({
        where: { id: userId },
        data: {
          isActive: false,
          deletedAt: now,
          sessionVersion: { increment: 1 },
        },
      });

      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: "USER_SOFT_DELETED",
          entity: "User",
          entityId: userId,
          before: { isActive: user.isActive, deletedAt: null },
          after: { isActive: false, deletedAt: now.toISOString() },
          ip,
        },
      });
    });

    revalidatePath("/users");
    revalidatePath("/audit-log");
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Failed to soft-delete user.");
  }
}

/**
 * Restores a soft-deleted user as Disabled (isActive: false) so Admin can
 * review role/password before re-enabling (N12 fix).
 */
export async function restoreUserAction(userId: string): Promise<ActionResponse> {
  try {
    const session = await requirePermission("users:manage");

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.deletedAt === null) {
      return { ok: false, error: "Soft-deleted user not found." };
    }

    const ip = await getRequestIp();

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          deletedAt: null,
          isActive: false,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: "USER_RESTORED",
          entity: "User",
          entityId: userId,
          before: {
            isActive: user.isActive,
            deletedAt: user.deletedAt?.toISOString() ?? null,
          },
          after: {
            isActive: false,
            deletedAt: null,
          },
          ip,
        },
      });
    });

    revalidatePath("/users");
    revalidatePath("/audit-log");
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Failed to restore user.");
  }
}

export async function resetUserPasswordAction(
  userId: string,
  temporaryPassword: string
): Promise<ActionResponse> {
  try {
    const session = await requirePermission("users:manage");

    const parsedPassword = passwordPolicySchema.safeParse(temporaryPassword);
    if (!parsedPassword.success) {
      return { ok: false, error: parsedPassword.error.issues[0]?.message ?? "Weak password" };
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.deletedAt !== null) {
      return { ok: false, error: "User not found or deleted." };
    }

    const passwordHash = await bcrypt.hash(parsedPassword.data, 12);
    const ip = await getRequestIp();
    const mustChangePassword = !keepsAdminSetPassword(user.role);

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          passwordHash,
          mustChangePassword,
          failedLoginAttempts: 0,
          lockedUntil: null,
          // Signs out every session that used the old password.
          sessionVersion: { increment: 1 },
        },
      });

      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: "USER_PASSWORD_RESET",
          entity: "User",
          entityId: user.id,
          before: {
            mustChangePassword: user.mustChangePassword,
            failedLoginAttempts: user.failedLoginAttempts,
            lockedUntil: user.lockedUntil ? user.lockedUntil.toISOString() : null,
          },
          after: {
            mustChangePassword,
            failedLoginAttempts: 0,
            lockedUntil: null,
          },
          ip,
        },
      });
    });

    revalidatePath("/users");
    revalidatePath("/audit-log");
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Failed to reset user password.");
  }
}

export async function forcePasswordChangeAction(userId: string): Promise<ActionResponse> {
  try {
    const session = await requirePermission("users:manage");

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.deletedAt !== null) {
      return { ok: false, error: "User not found or deleted." };
    }

    if (user.mustChangePassword) {
      return { ok: true };
    }

    const ip = await getRequestIp();

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { mustChangePassword: true },
      });

      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: "USER_FORCE_PASSWORD_CHANGE",
          entity: "User",
          entityId: user.id,
          before: { mustChangePassword: false },
          after: { mustChangePassword: true },
          ip,
        },
      });
    });

    revalidatePath("/users");
    revalidatePath("/audit-log");
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Failed to enforce password change.");
  }
}

export async function updateSettingsAction(formData: FormData): Promise<ActionResponse> {
  try {
    const session = await requirePermission("settings:manage");

    const parsed = updateSettingsSchema.safeParse({
      businessName: formData.get("businessName"),
      address: formData.get("address") || "",
      phone: formData.get("phone") || "",
      tagline: formData.get("tagline") || "",
      website: formData.get("website") || "",
      bankDetails: formData.get("bankDetails") || "",
      signatoryName: formData.get("signatoryName") || "",
      signatoryTitle: formData.get("signatoryTitle") || "",
      signatoryPhone: formData.get("signatoryPhone") || "",
      invoicePrefix: formData.get("invoicePrefix"),
      currency: formData.get("currency") || "BDT",
      language: "en",
      taxEnabled: formData.get("taxEnabled") === "on",
      taxRate: formData.get("taxRate") || 0,
    });

    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid settings" };
    }

    const existing = await prisma.setting.findUnique({ where: { id: "default" } });
    const ip = await getRequestIp();
    const data = {
      businessName: parsed.data.businessName,
      address: parsed.data.address || null,
      phone: parsed.data.phone || null,
      tagline: parsed.data.tagline || null,
      website: parsed.data.website || null,
      bankDetails: parsed.data.bankDetails || null,
      signatoryName: parsed.data.signatoryName || null,
      signatoryTitle: parsed.data.signatoryTitle || null,
      signatoryPhone: parsed.data.signatoryPhone || null,
      invoicePrefix: parsed.data.invoicePrefix,
      currency: parsed.data.currency,
      language: "en",
      taxEnabled: parsed.data.taxEnabled,
      taxRate: parsed.data.taxEnabled ? parsed.data.taxRate : 0,
    };

    await prisma.$transaction(async (tx) => {
      const updated = await tx.setting.upsert({
        where: { id: "default" },
        update: data,
        create: { id: "default", ...data },
      });

      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: "SETTINGS_UPDATED",
          entity: "Setting",
          entityId: "default",
          before: existing
            ? {
                businessName: existing.businessName,
                address: existing.address,
                phone: existing.phone,
                tagline: existing.tagline,
                website: existing.website,
                bankDetails: existing.bankDetails,
                signatoryName: existing.signatoryName,
                signatoryTitle: existing.signatoryTitle,
                signatoryPhone: existing.signatoryPhone,
                invoicePrefix: existing.invoicePrefix,
                currency: existing.currency,
                language: existing.language,
                taxEnabled: existing.taxEnabled,
                taxRate: Number(existing.taxRate),
              }
            : undefined,
          after: {
            businessName: updated.businessName,
            address: updated.address,
            phone: updated.phone,
            tagline: updated.tagline,
            website: updated.website,
            bankDetails: updated.bankDetails,
            signatoryName: updated.signatoryName,
            signatoryTitle: updated.signatoryTitle,
            signatoryPhone: updated.signatoryPhone,
            invoicePrefix: updated.invoicePrefix,
            currency: updated.currency,
            language: updated.language,
            taxEnabled: updated.taxEnabled,
            taxRate: Number(updated.taxRate),
          },
          ip,
        },
      });
    });

    revalidatePath("/users");
    revalidatePath("/products");
    revalidatePath("/approvals");
    revalidatePath("/dashboard");
    revalidatePath("/audit-log");
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (error) {
    return handleActionError(error, "Failed to update settings.");
  }
}
