# Build Plan: Phases 2–4

How the rest of the system will be built on the Phase 1 + Phase 2 foundations. Read with
`docs/DESIGN.md` (what the business needs) and `PROJECT_RULES.md` (how code must be written).

## Decisions (fixed, 2026-12-03)

| Topic | Decision | Why |
|---|---|---|
| Stock unit | Ledger quantities are **whole pieces**. Boxes and sq ft are display/entry conversions only. `units_per_box` must be a whole number. | `stock_movements` is append-only; fractional boxes drift (7 × 1/7 box = 1.0003). |
| Prices | Everything is **per piece**: variant purchase/selling prices, stock-in cost, sale price, adjustment cost. Line total = price x pieces, rounded once to money. Pieces per box is reference only. Migration `20261204010000_prices_per_piece` converted old box prices (÷ pieces per box, 2 dp). | Stock is counted in pieces, so pricing matches it. |
| Sq ft entry | A sq ft quantity is converted to pieces **rounded up** (you cannot sell part of a plank). The rounded quantity is shown before saving. | Flooring practice. |
| Low-stock level | Stored in **boxes** (a threshold, not a ledger figure); compared as `pieces < level × units_per_box`. | Keeps the catalog UI unchanged. |
| Cost visibility | Purchase price, unit cost, stock value and profit: **Admin + Shareholder only**, stripped on the server for Managers (`catalog:view_cost`). | Business choice. |
| Cost method | **Weighted average per variant, derived from the ledger**: every movement stores `unit_cost` (per piece). Average cost = Σ(qty × unit_cost) / Σ qty over the variant's SELLABLE movements, computed with the variant row locked. Reversals carry the original cost, so a cancellation removes exactly the value it added. | Any cost figure can be traced to movements, like stock. |
| Landed cost | Transport/unloading cost of a Stock In is split across its lines by line value (`allocateProportionally`) and added to unit cost. | DESIGN 4.3. |
| Entry dates | Business date (Asia/Dhaka). Not in the future. Past dates allowed while the month is open. | Period lock protects closed months. |
| Cancellation | Admin only, reason required, through `cancelEntry`. Counter-movements are dated **on the original entry date** (the original month must be open). | Month figures stay correct. |
| Sheets sync | Worker + admin screen built; disabled until `GOOGLE_SERVICE_ACCOUNT_*` and a spreadsheet id are set. | No credentials yet. |
| Supplier / Customer | Master tables are built **first in Phase 2** (DESIGN put them in Phase 3, but Stock In and Sales need them). | Dependency order. |

## Shared entry pattern (every module)

Each entry type gets:
- tables with `status EntryStatus`, `entry_date`, `created_by`, `approved_by/at`, `reject_reason`,
  `cancelled_by/at`, `cancel_reason`, `note`, `created_at/updated_at`;
- `src/lib/entries/handlers/<type>.ts`: `EntryHandler` (`load`, `transition`, `onApprove`, `onCancel`,
  `countPendingInRange`), registered in `src/lib/entries/handlers/index.ts` (imported by every page
  and action that uses the engine);
- `src/lib/<module>/schema.ts` (Zod, Decimal money/qty) and `service.ts` (create/edit callbacks);
- `src/app/(dashboard)/<module>/actions.ts`: create, resubmit, approve, reject, cancel via the engine;
- list page with filters (date, status, party, creator), totals, and a detail page;
- Managers see approved rows + their own; Shareholders read-only; Admin everything.
- tests: handler unit tests (stock/money effects, permission, status) with a fake tx.

The Approvals inbox lists catalog change requests **and** every pending entry type, with batch approve.

## Module order and scope

| # | Module | Tables | On approve | On cancel |
|---|---|---|---|---|
| 0 | Audit bug fixes | (see Task 1) | | |
| 1 | Suppliers & Customers | `suppliers`, `customers` (opening balance, soft delete) | — (master data, admin direct; manager creates customers directly per DESIGN 7) | — |
| 2 | Stock In | `stock_ins`, `stock_in_items` | +SELLABLE STOCK_IN movements with landed unit cost; document no. `STOCK_IN`; paid amount recorded as a supplier payment row | REVERSAL movements (refused if the stock was already sold) |
| 3 | Sales & Invoices | `sales`, `sale_items` | re-check stock per batch; SALE movements at current average cost (`cost_at_sale`); invoice no.; paid amount → customer payment | REVERSAL movements; invoice keeps its number, shown CANCELLED |
| 4 | Returns | `sale_returns`, `sale_return_items` | linked to sale lines, qty ≤ sold − already returned; RETURN_GOOD (SELLABLE) / RETURN_DAMAGED (DAMAGED) at the line's cost; refund type REDUCE_DUE / CASH_REFUND / CREDIT_NOTE | REVERSAL |
| 5 | Stock Adjustments + Stock page | `stock_adjustments`, `stock_adjustment_items` | ±ADJUSTMENT per bucket, reason required; negative lines at average cost | REVERSAL |
| 6 | Expenses | `expense_categories`, `expenses` | counts in P&L and cash | status only |
| 7 | Payments | `payments` (CUSTOMER_IN / SUPPLIER_OUT, method CASH/BANK/MOBILE) | balances | status only |
| 8 | Partners & Profit | `partners`, `partner_transactions` | statements | status only |
| 9 | Dashboard + Reports + Export | — | Excel (SheetJS) and PDF (printable HTML → browser PDF; invoice print page) | |
| 10 | Month closing screen | uses `period_locks` | snapshot (sales, COGS, stock value, expenses, profit) | reopen with reason |
| 11 | Google Sheets sync | `sync_settings` | worker route (cron), retry, rebuild | |

Balances are never stored; they are computed from approved rows:
- Customer due = opening + approved sale totals − approved customer payments − return credits (REDUCE_DUE/CREDIT_NOTE).
- Supplier payable = opening + approved stock-in totals − approved supplier payments.
- Cash/bank = customer payments − supplier payments − expenses − cash refunds ± partner transactions.
- Net profit = sales − COGS − (returns value − returned cost) − expenses.

## Definition of done for each module
`npm run typecheck`, `npm test`, `npm run lint` pass; migration committed; README roadmap updated;
manual test steps given to the user.

## Progress

| Step | Status |
|---|---|
| 0. Audit bug fixes | Done 2026-12-03 (migration `20261203030000_audit_fixes_pieces_unit`) |
| 1. Suppliers & Customers | Done (statements with running balance) |
| 2. Stock In | Done (GRN numbers, landed cost incl. transport) |
| 3. Sales & invoices | Done (line discounts, printable invoice, inline new customer) |
| 4. Returns | Done (per-line limit incl. pending returns; good/damaged buckets) |
| 5. Stock adjustments + stock page | Done (per-variant ledger, low stock) |
| 6. Expenses, Payments | Done |
| 7. Partners & profit | Done |
| 8. Dashboard, Reports & Excel export | Done (migration `20261203040000_business_modules`) |
| 9. Month closing | Done (closing snapshot stored on the lock) |
| 10. Google Sheets sync | Done; needs service-account credentials + `CRON_SECRET` |
| 11. Audit bugs (round 2) | Done: lookup survives bad pcs/box; spoofable IP header; pcs/box frozen after movements; blank Manager purchase price must be set by Admin; clear error for legacy variants; signed-out redirect |
| 12. Workflow | Done: CI (typecheck, lint, tests, build, migrations), README migration + backup notes |
| 13. Audit round 3 | Done (migration `20261203050000_sync_run_lease`): cost hidden on return/adjustment detail; route handlers check live session; cash refunds only on fully paid invoices; payments capped at what is owed; paid invoices hidden from payment picker; Managers see only their own supplier payments; damaged stock written off at zero value; stock check date-aware for back-dated entries; one sync run at a time and a bad row no longer blocks its tab; migrations only on Production builds; partner archive + link released on role change; export audit logs IP |

Step 0 covered: stock in whole pieces with `unit_cost` per movement; cost prices hidden from Managers
(products, approvals); change requests apply only changed fields and refuse stale ones; archive blocked
while stock is on hand; atomic last-admin guard; session revocation (`session_version`) on password
reset/change, disable, delete and role change; atomic login lockout with constant-time failures;
future-dated entries refused; approvals paginated; security headers.

Deliberate deviation: money paid together with a stock-in or a sale is stored on that document
(`paid_amount`, `payment_method`), not as a separate payment row. Later payments are Payment entries.
