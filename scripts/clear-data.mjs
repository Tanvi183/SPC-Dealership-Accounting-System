// Deletes ALL business data and every non-admin user, keeping only:
//   - users with role ADMIN (their credentials and sessions)
//   - settings and sync_settings (business name, currency, invoice prefix, sync config)
//   - expense_categories (the default Rent/Transport/... list the migrations create)
// Schema and migrations are untouched. Document numbering restarts (document_sequences is cleared).
//
//   node scripts/clear-data.mjs          -> dry run: shows what would be deleted
//   node scripts/clear-data.mjs --yes    -> actually deletes (cannot be undone)
import { PrismaClient } from "@prisma/client";

try {
  process.loadEnvFile?.(".env");
} catch {
  // variables may come from the environment
}

const KEEP = new Set(["users", "settings", "sync_settings", "expense_categories"]);
const prisma = new PrismaClient();
const apply = process.argv.includes("--yes");

const host = (process.env.DATABASE_URL ?? "").match(/@([^/?]+)/)?.[1] ?? "unknown host";
console.log(`Database: ${host}\n`);

const tables = (
  await prisma.$queryRaw`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations' ORDER BY table_name`
).map((r) => r.table_name);
const clear = tables.filter((t) => !KEEP.has(t));

const admins = await prisma.user.findMany({ where: { role: "ADMIN" }, select: { email: true } });
if (admins.length === 0) {
  console.error("No ADMIN user exists: refusing to continue, you would be locked out.");
  process.exit(1);
}

for (const t of clear) {
  const [{ n }] = await prisma.$queryRawUnsafe(`SELECT COUNT(*)::int AS n FROM "${t}"`);
  console.log(`  clear  ${t.padEnd(26)} ${n} rows`);
}
const [{ n: others }] = await prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM users WHERE role <> 'ADMIN'`;
console.log(`  delete users that are not ADMIN: ${others}`);
console.log(`  KEEP   admin users: ${admins.map((a) => a.email).join(", ")}`);
console.log(`  KEEP   settings, sync_settings, expense_categories\n`);

if (!apply) {
  console.log("Dry run only. Nothing was deleted. Re-run with --yes to delete.");
  await prisma.$disconnect();
  process.exit(0);
}

await prisma.$transaction(async (tx) => {
  // stock_movements is append-only (triggers reject UPDATE/DELETE/TRUNCATE). For this deliberate full
  // wipe, switch those triggers off and back on inside the same transaction, so they are active again
  // when it commits (and untouched if anything fails).
  await tx.$executeRawUnsafe(`ALTER TABLE "stock_movements" DISABLE TRIGGER USER`);
  await tx.$executeRawUnsafe(`TRUNCATE TABLE ${clear.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY`);
  await tx.$executeRawUnsafe(`ALTER TABLE "stock_movements" ENABLE TRIGGER USER`);
  await tx.$executeRawUnsafe(`DELETE FROM users WHERE role <> 'ADMIN'`);
});
console.log("Done. Everything was cleared except the admin user(s) and settings.");
await prisma.$disconnect();
