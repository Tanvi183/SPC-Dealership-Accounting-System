import { requirePagePermission } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/page-header";
import { LoadErrorBanner } from "@/components/load-error-banner";
import { UserManagementClient, type BusinessSettingsDto, type UserRow } from "./user-management-client";

const DEFAULT_SETTINGS: BusinessSettingsDto = {
  businessName: "SPC Dealership",
  address: "",
  phone: "",
  tagline: "",
  website: "",
  bankDetails: "",
  signatoryName: "",
  signatoryTitle: "",
  signatoryPhone: "",
  invoicePrefix: "SPC",
  currency: "BDT",
  language: "en",
  taxEnabled: false,
  taxRate: 0,
};

export default async function UsersPage() {
  const session = await requirePagePermission("users:manage");

  let users: UserRow[] = [];
  let settings: BusinessSettingsDto = DEFAULT_SETTINGS;

  let loadError = false;
  try {
    const [dbUsers, dbSetting] = await Promise.all([
      prisma.user.findMany({
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          name: true,
          email: true,
          username: true,
          phone: true,
          role: true,
          isActive: true,
          mustChangePassword: true,
          lockedUntil: true,
          lastLogin: true,
          deletedAt: true,
          createdAt: true,
        },
      }),
      prisma.setting.findUnique({ where: { id: "default" } }),
    ]);

    users = dbUsers.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      username: u.username,
      phone: u.phone,
      role: u.role,
      isActive: u.isActive,
      mustChangePassword: u.mustChangePassword,
      lockedUntil: u.lockedUntil ? u.lockedUntil.toISOString() : null,
      lastLogin: u.lastLogin ? u.lastLogin.toISOString() : null,
      deletedAt: u.deletedAt ? u.deletedAt.toISOString() : null,
      createdAt: u.createdAt.toISOString(),
    }));

    if (dbSetting) {
      settings = {
        businessName: dbSetting.businessName,
        address: dbSetting.address ?? "",
        phone: dbSetting.phone ?? "",
        tagline: dbSetting.tagline ?? "",
        website: dbSetting.website ?? "",
        bankDetails: dbSetting.bankDetails ?? "",
        signatoryName: dbSetting.signatoryName ?? "",
        signatoryTitle: dbSetting.signatoryTitle ?? "",
        signatoryPhone: dbSetting.signatoryPhone ?? "",
        invoicePrefix: dbSetting.invoicePrefix,
        currency: dbSetting.currency === "USD" ? "USD" : "BDT",
        language: "en",
        taxEnabled: dbSetting.taxEnabled,
        taxRate: Number(dbSetting.taxRate),
      };
    }
  } catch (error) {
    loadError = true;
    console.error("Failed to load users and settings:", error);
    users = [];
  }

  return (
    <div>
      <PageHeader
        title="Users & Settings"
        description="Admin-only account management and business configuration. Disabled or deleted users cannot sign in while preserving ledger history."
      />
      {loadError && <LoadErrorBanner what="users and settings" />}
      <UserManagementClient users={users} currentUserId={session.user.id} settings={settings} />
    </div>
  );
}
