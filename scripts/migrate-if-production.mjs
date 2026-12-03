// Applies pending Prisma migrations during a Vercel build, but only for production deploys.
// Preview deploys (every pushed branch) must not migrate the production database; give the
// Preview environment its own DATABASE_URL(_UNPOOLED) and set MIGRATE_ON_BUILD=true there if
// you want previews to migrate that separate database.
import { spawnSync } from "node:child_process";

const env = process.env.VERCEL_ENV;
const forced = process.env.MIGRATE_ON_BUILD === "true";

if (env !== "production" && !forced) {
  console.log(`[migrate] VERCEL_ENV=${env ?? "unset"}: skipping prisma migrate deploy (set MIGRATE_ON_BUILD=true to run it).`);
  process.exit(0);
}

console.log(`[migrate] VERCEL_ENV=${env ?? "unset"}: running prisma migrate deploy`);
const r = spawnSync("npx", ["prisma", "migrate", "deploy"], { stdio: "inherit", shell: process.platform === "win32" });
process.exit(r.status ?? 1);
