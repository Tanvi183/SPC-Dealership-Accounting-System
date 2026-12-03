# Rules for the AI agent
- Read docs/DESIGN.md before any task.
- Stack: Next.js (App Router), TypeScript, Prisma 6, PostgreSQL, Auth.js, Tailwind, shadcn/ui, Zod.
- Stock is NEVER edited directly. It is calculated from approved rows in stock_movements.
- Manager entries are PENDING and must never change stock, balances or the dashboard until an admin approves.
- Approval must run inside one database transaction.
- No public registration. Only the admin creates users.
- Enforce roles (ADMIN, MANAGER, SHAREHOLDER) on the server for every action.
- Soft delete only. Corrections are reversing entries.
- Do one task at a time. After each task, tell me the exact commands to run and how to test it.

## Foundations every Phase 2-4 module must use
- **Approval workflow:** create, approve, reject, resubmit and cancel entries only through `src/lib/entries/engine.ts`. A module registers an `EntryHandler` (`src/lib/entries/types.ts`) and never changes an entry's `status` itself. The engine handles permissions, the period lock, the race-safe status change, the audit log and the Google Sheets sync job in one transaction.
- **Stock:** write `stock_movements` only through `src/lib/stock-ledger.ts` (`postStockMovements`, `reverseStockMovementsForSource`), from a handler's `onApprove` / `onCancel`. The database rejects UPDATE/DELETE on that table.
- **Money and quantities:** use `Decimal` from `src/lib/money.ts` for every calculation (never JavaScript numbers). Parse input with `moneyAmountSchema` / `quantitySchema`. Round money to 2 dp and quantities to 4 dp. Convert to number only to display.
- **Dates:** decide business days and months with `src/lib/business-time.ts` and the business time zone from `getBusinessTimeZone()` (Asia/Dhaka), never with `getUTC*()` or the server's zone. Filter date ranges with `gte start` / `lt endExclusive`.
- **Period lock:** any write dated in a month must call `assertPeriodOpen` in its transaction (the engine already does). Close/reopen months with `lockPeriod` / `reopenPeriod`.
- **Document numbers:** assign invoice and other numbers with `nextDocumentNumber` inside the approval transaction only.
- **Errors for users:** throw `UserFacingError` (or a subclass) for broken business rules so the message reaches the user.

//new