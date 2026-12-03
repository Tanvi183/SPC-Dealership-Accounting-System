# SPC Dealership Accounting System

Login-only, role-based accounting and inventory system for an SPC product dealership partnership (Flooring, Wall Panels, Skirting, Accessories).

## Core Principles

- **Login only:** No public landing page or registration. Admin creates all accounts.
- **Approval first:** Manager entries and catalog change requests save as `PENDING` and never affect stock, catalog, balances, or dashboard metrics until approved by the Admin.
- **Immutable ledger:** Stock is never edited directly; it is computed from approved `stock_movements`, in whole pieces. Soft deletes only (`isActive` / `deletedAt`).
- **Server-side RBAC:** Every page and server action verifies live user status and role permissions (`ADMIN`, `MANAGER`, `SHAREHOLDER`) against PostgreSQL on every request.

## Tech Stack

- **Framework:** Next.js 15 (App Router) + TypeScript
- **Database & ORM:** PostgreSQL + Prisma 6
- **Authentication:** Auth.js v5 (Credentials, bcrypt, forced first-login password change, 5-attempt lockout with automatic expiry reset)
- **Styling:** Tailwind CSS v4 + shadcn/ui
- **Validation & Testing:** Zod + Vitest
- **Charts & exports:** Recharts; built-in XLSX writer; browser print for PDF

## Quick Start

1. **Configure environment variables:**
   Copy `.env.example` to `.env`, set `DATABASE_URL` to your PostgreSQL instance, set a strong `AUTH_SECRET`, and configure `ADMIN_EMAIL` / `ADMIN_PASSWORD`.

2. **Apply the committed migrations & generate Prisma Client:**
   ```bash
   npx prisma migrate deploy
   npx prisma generate
   ```
   Migrations live in `prisma/migrations` and are committed. After changing `schema.prisma`, create a new one with `npx prisma migrate dev --name <change>` against a development database.

   *Database previously created with `prisma db push`?* Mark the initial migration as already applied once, instead of re-running it:
   ```bash
   npx prisma migrate resolve --applied 20261203000000_init
   ```
   Then run `npx prisma migrate deploy` to apply the later migrations (`…_phase2_foundations`, `…_stock_lookup_search`, `…_audit_fixes_pieces_unit`, `…_business_modules`, `…_sync_run_lease`).

   > **Always run `npx prisma migrate deploy` before starting a new version.** The app expects every committed migration to be applied; a missing one shows up as "relation does not exist" errors. `prisma migrate deploy` only applies pending migrations and never drops data. Take a backup first (see *Backups* below).
   (If that database predates the `audit_logs (ip, action, created_at)` index, create it manually: `CREATE INDEX "audit_logs_ip_action_created_at_idx" ON "audit_logs"("ip", "action", "created_at");`)

   **Vercel:** the `vercel-build` script runs `scripts/migrate-if-production.mjs` before `next build`. It applies pending migrations **only for Production deploys** (`VERCEL_ENV=production`), to the database in `DATABASE_URL_UNPOOLED`. Preview deploys (any pushed branch) skip migrations, so an unmerged branch can never change the production schema.
   - Give the **Preview** environment its own database (e.g. a Neon branch) in Vercel → Settings → Environment Variables. Never point Preview at the production database.
   - To migrate that preview database on each preview build, also set `MIGRATE_ON_BUILD=true` for Preview only.

   **Protect `main`:** in GitHub → Settings → Branches, add a rule for `main`: require a pull request, require the CI checks (`check` and `migrations`) to pass, and block force pushes. Production deploys only from `main`.

3. **Seed initial Admin account & default business settings:**
   ```bash
   npx prisma db seed
   ```
   *(By default, the seeded Admin is flagged with `mustChangePassword: true` unless `ADMIN_SKIP_PASSWORD_CHANGE="true"` is set.)*

4. **Run the development server:**
   ```bash
   npm run dev
   ```

5. **Run checks (the same ones CI runs on every push):**
   ```bash
   npm run typecheck
   npm run lint
   npm test
   npm run build
   ```
   GitHub Actions (`.github/workflows/ci.yml`) runs these plus a job that applies all migrations to an empty Postgres 16 and checks the schema matches them.

## Optional environment variables

| Variable | Purpose |
| --- | --- |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` | Google Sheets backup. Share the sheet with the service account as Editor, then set the sheet link on **Sheets Backup**. Without them entries queue safely. |
| `CRON_SECRET` | 16+ random characters. Vercel Cron sends it to `/api/sync/run` (scheduled daily in `vercel.json`; Vercel Pro allows more often). |
| `TRUST_PROXY` | `"true"` only behind your own reverse proxy (trusts `x-forwarded-for` for audit IPs). |
| `MIGRATE_ON_BUILD` | `"true"` to run migrations in a non-production Vercel build (Preview with its own database only). |
| `BEHIND_CLOUDFLARE` | `"true"` only when all traffic goes through Cloudflare (trusts `cf-connecting-ip`). |

## Money rules worth knowing

- A payment cannot be more than what is owed: a customer payment linked to an invoice is capped at that invoice's remaining due (and at the customer's total due); a supplier payment at the current payable. Checked when saving and again when approving.
- A return can be paid out in cash (**Cash refund**) only when its invoice is fully paid; otherwise choose **Reduce customer due**.
- Goods returned or adjusted into **Damaged** stock carry no value (written off) unless a salvage value is typed in.
- Supplier payments are visible to Admin and Shareholders; a Manager only sees the supplier payments they entered.
- Leaving partners are **archived** (Partners → Edit → Archive partner): history stays, they drop out of the 100% share total and profit sharing.

## Backups

The PostgreSQL database is the only source of truth; the Google Sheet is a convenience copy, not a backup you can restore from.

- **Neon:** keep point-in-time restore enabled (Project → Settings → Storage → history retention; 7+ days recommended). Before every migration, create a branch as a restore point: *Branches → Create branch* from `main`.
- **Any Postgres:** take a dump before every deploy that contains a migration, and on a schedule (daily), and keep copies off the database host:
  ```bash
  pg_dump "$DATABASE_URL_UNPOOLED" --format=custom --file=spc-$(date +%F).dump
  # restore into an EMPTY database:
  pg_restore --no-owner --dbname "$RESTORE_DATABASE_URL" spc-YYYY-MM-DD.dump
  ```
- Test a restore at least once a quarter: restore into a scratch database and open the app against it.

## Delivery Roadmap

- **Phase 1 (Implemented):** Project setup, Phase 1 Prisma schema (`User`, `Category`, `Product`, `Variant`, `PriceHistory`, `ChangeRequest`, `Setting`, `AuditLog`), login-only Auth.js credentials flow, live DB session verification, forced first-login password change, central RBAC permissions, filterable Audit Log with before/after diffs, User & Settings management, 3-level SPC Product Catalog with dynamic category fields, unit conversion (`BOX` base unit with `PIECE`/`SQFT` conversions), cascading soft-delete/restore, Manager catalog change requests & Admin approval inbox, and server-action permission unit tests.
- **Phase 2 foundations (Implemented):** shared approval engine (`src/lib/entries`), append-only `stock_movements` ledger enforced by database trigger and CHECK constraints (`src/lib/stock-ledger.ts`), month closing with advisory-locked period checks (`src/lib/period-lock.ts`), gap-free yearly invoice counters (`src/lib/document-numbers.ts`), Google Sheets sync queue table (`src/lib/sync-queue.ts`), exact Decimal money maths (`src/lib/money.ts`), and business time zone handling (`src/lib/business-time.ts`, default Asia/Dhaka). See `PROJECT_RULES.md`.
- **Phase 2 (Implemented):** Stock In (landed cost with transport), Sales & printable invoices, Returns (Good → sellable, Damaged → damaged stock), Stock Adjustments, current stock and per-variant ledger, approval queue with batch approve.
- **Phase 3 (Implemented):** Expenses with categories, Payments (customer collections, supplier payments), Customers & dues and Suppliers & payables with running statements, Partners with profit share, capital, withdrawals and dividends.
- **Phase 4 (Implemented):** Dashboard with period filter and trend chart, Reports with Excel export and print/PDF, Month Closing with closing snapshot, one-way Google Sheets backup (queue, retry, rebuild, daily cron).
