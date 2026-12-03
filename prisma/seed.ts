import { PrismaClient, Role } from "@prisma/client";
import bcrypt from "bcryptjs";
import { passwordPolicySchema } from "../src/lib/validators";

// Support running directly via `npx tsx prisma/seed.ts` as well as `npx prisma db seed`
if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD) {
  try {
    process.loadEnvFile?.(".env");
  } catch {
    // Ignore if .env is not present and variables are supplied by the environment
  }
}

const prisma = new PrismaClient();

async function main() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  const name = process.env.ADMIN_NAME?.trim() || "System Admin";
  const skipPasswordChange = process.env.ADMIN_SKIP_PASSWORD_CHANGE === "true";

  if (!email || !password) {
    throw new Error(
      "Missing ADMIN_EMAIL or ADMIN_PASSWORD in .env. Please set both before running the seed script."
    );
  }

  const parsedPassword = passwordPolicySchema.safeParse(password);
  if (!parsedPassword.success) {
    throw new Error(
      `ADMIN_PASSWORD does not meet password policy: ${parsedPassword.error.issues[0]?.message}`
    );
  }

  // Upsert default business settings
  await prisma.setting.upsert({
    where: { id: "default" },
    update: {},
    create: {
      id: "default",
      businessName: "SPC Dealership",
      invoicePrefix: "SPC",
      currency: "BDT",
      language: "en",
      taxEnabled: false,
      taxRate: 0,
    },
  });

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    console.log(`Admin user already exists (${existing.email}, role: ${existing.role}). Skipping creation.`);
    return;
  }

  const passwordHash = await bcrypt.hash(parsedPassword.data, 12);
  const usernameTaken = await prisma.user.findUnique({ where: { username: "admin" } });

  const admin = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        name,
        email,
        username: usernameTaken ? null : "admin",
        passwordHash,
        role: Role.ADMIN,
        isActive: true,
        mustChangePassword: !skipPasswordChange,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        mustChangePassword: true,
      },
    });

    await tx.auditLog.create({
      data: {
        userId: created.id,
        action: "ADMIN_SEEDED",
        entity: "User",
        entityId: created.id,
        after: {
          name: created.name,
          email: created.email,
          role: created.role,
          mustChangePassword: created.mustChangePassword,
        },
      },
    });

    return created;
  });

  console.log(
    `Seeded initial admin user: ${admin.email} (${admin.role}, mustChangePassword: ${admin.mustChangePassword})`
  );
}

main()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
