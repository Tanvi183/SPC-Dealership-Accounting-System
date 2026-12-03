"use server";

import bcrypt from "bcryptjs";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { changePasswordSchema } from "@/lib/validators";
import { getRequestIp } from "@/lib/audit";

export interface ChangePasswordResult {
  ok: boolean;
  error?: string;
}

export async function changePasswordAction(formData: FormData): Promise<ChangePasswordResult> {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { ok: false, error: "You must be signed in." };
    }

    const parsed = changePasswordSchema.safeParse({
      currentPassword: formData.get("currentPassword"),
      newPassword: formData.get("newPassword"),
      confirmPassword: formData.get("confirmPassword"),
    });

    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
    }

    const user = await prisma.user.findUnique({ where: { id: session.user.id } });
    if (!user || !user.isActive || user.deletedAt !== null) {
      return { ok: false, error: "Account not found or inactive." };
    }

    const matches = await bcrypt.compare(parsed.data.currentPassword, user.passwordHash);
    if (!matches) {
      return { ok: false, error: "Current password is incorrect." };
    }

    const sameAsCurrent = await bcrypt.compare(parsed.data.newPassword, user.passwordHash);
    if (sameAsCurrent) {
      return { ok: false, error: "New password must be different from your current password." };
    }

    const newHash = await bcrypt.hash(parsed.data.newPassword, 12);
    const ip = await getRequestIp();

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash: newHash,
          mustChangePassword: false,
          // Signs out every other session that used the old password.
          sessionVersion: { increment: 1 },
        },
      });

      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: "PASSWORD_CHANGED",
          entity: "User",
          entityId: user.id,
          before: { mustChangePassword: user.mustChangePassword },
          after: { mustChangePassword: false },
          ip,
        },
      });
    });

    return { ok: true };
  } catch (error) {
    console.error("Password change failed:", error);
    return { ok: false, error: "Unable to update password right now. Please try again." };
  }
}
