# SPC Dealership Accounting System: Workflow and System Design

**Prepared for:** SPC product dealership (partnership business)  
**Version:** 1.0 (planning document)

---

## 1. Purpose and Scope

This document describes how the web application for our SPC product dealership will work and how it will be built. It covers users and permissions, every business workflow, the stock and money rules, the database design, the dashboard, security, the technology stack, and the delivery plan.

### Business summary
- We are a local dealer of SPC products (floor, wall panel, skirting, accessories and similar).
- We buy stock from a factory, keep it in stock, and sell to customers.
- Customers sometimes return products after a sale.
- The business has partners (shareholders) who need clear visibility of sales, stock, returns, expenses and profit.

### Key design principles
- **Login only.** No landing page and no public registration. The first screen is the login page, then the dashboard.
- **Approval first.** Manager entries do not count anywhere until the admin approves them.
- **Ledger based.** Stock and money are never overwritten. Every change is a new record, so history is always complete.
- **Nothing is really deleted.** Records are cancelled or reversed, never erased.
- **Server-side security.** Permissions are enforced on the server, not only hidden in the screen.

---

## 2. Users and Permissions

There are three roles. Users are created only by the admin.

| Capability | Admin | Manager | Shareholder |
| --- | --- | --- | --- |
| Log in | Yes | Yes | Yes |
| Create, disable, reset users | Yes | No | No |
| Manage categories, products, prices | Yes | Request via entry (needs approval) | No |
| Create entries (stock in, sale, return, expense) | Yes, auto-approved | Yes, saved as Pending | No |
| Approve or reject entries | Yes | No | No |
| Edit or cancel an approved record | Yes (logged, reason required) | Can only submit a request, admin decides | No |
| View dashboard | Everything | Approved data plus own pending items | Everything, read-only |
| View history (sales, stock, returns, expenses) | All | Approved data plus own entries | All, read-only |
| View partner profit and withdrawals | Yes | No | Yes (read-only) |
| View audit log | Yes | No | No |
| Close month / lock period | Yes | No | No |
| Export reports | Yes | Limited | Yes (read-only reports) |

### Role notes
- **Admin** has full control, including user management, approvals, corrections, settings and period locking.
- **Manager** does the daily data entry. Nothing a manager enters affects stock, dashboard or reports until the admin approves it.
- **Shareholder** is a partner with view-only access. A shareholder cannot create, edit or approve anything.

---

## 3. Entry Lifecycle and Approval Workflow

Every entry (stock in, sale, return, expense, adjustment, payment) follows the same lifecycle.

```text
Manager saves entry
      |
      v
  PENDING  ----- Admin approves ---->  APPROVED  (counts in stock, dashboard, reports)
      |
      +--------- Admin rejects ----->  REJECTED  (reason is mandatory)
                                          |
                                          v
                              Manager edits and resubmits -> PENDING
```

Admin-created entries skip the pending step and are approved immediately.

### Statuses

| Status | Meaning | Counts in dashboard and stock? |
| --- | --- | --- |
| Draft | Saved but not submitted (optional) | No |
| Pending | Waiting for admin review | No |
| Approved | Accepted by admin | Yes |
| Rejected | Sent back with a reason | No |
| Cancelled | Approved record that was reversed later | Reversed by a counter entry |

### Rules
- Pending and rejected entries never change stock, balances or dashboard numbers.
- The admin has a Pending Approvals inbox with a count badge, filterable by type, manager and date.
- Rejection requires a written reason. The manager sees it and can fix and resubmit.
- The admin can approve one entry, several at once, or edit before approving (the edit is logged).
- Every status change records who did it and when.
- Edit or delete of approved records by a manager is a change request. The request goes to the admin, and the original stays unchanged until the admin approves it.
- A stock-affecting approval is re-checked at approval time. If stock is no longer enough (for a sale), the admin is warned and can reject.

---

## 4. Business Workflows

### 4.1 Login and user management
- User opens the site and sees only the login page.
- User enters username/email and password. After success they land on the dashboard shaped by their role.
- Admin creates a user: name, phone, email, role, temporary password. The user must change the password at first login.
- Admin can disable a user (they can no longer log in, but their history stays) and reset passwords.
- After repeated wrong passwords the account is temporarily locked. Sessions expire after inactivity.

### 4.2 Product setup
Products use a three-level structure, because each category has different fields.

```text
Category   (SPC Floor, Wall Panel, Skirting, Accessories ...)
  └── Product / Design   (for example "Oak Grey", code SPC-101)
        └── Variant       (thickness, size, color, unit) ← this is what is stocked and sold
```

- Admin creates a category and defines its custom fields (for example, flooring: thickness, size, pieces per box, sq ft per box; skirting: length, color).
- Admin adds products/designs under the category with a code, name, image and description.
- Admin adds variants with attribute values, unit, purchase price, selling price, and a low-stock level.
- Price changes are stored with a date, so old sales keep the price they were made at.
- **Units.** The app stores a base unit per variant and a conversion (for example 1 box = 10 pieces = 25 sq ft). Stock is kept in the base unit and shown in whichever unit the user prefers.

### 4.3 Stock In (purchase from factory)
- Manager (or admin) opens Stock In and selects the supplier/factory and date.
- Adds items: variant, quantity and unit, purchase price, and batch/lot number.
- Enters transport or unloading cost if any (it can be added to landed cost).
- Enters the payment to the supplier: paid now, partly paid, or on credit.
- Submits. Status is Pending (manager) or Approved (admin).
- On approval: stock increases in the ledger, and the supplier payable is updated.

### 4.4 Sale
- Manager (or admin) opens New Sale, selects or creates a customer.
- Adds items: variant, batch, quantity, price (defaults to the selling price, editable within rules), discount.
- The app shows available stock per batch and blocks sales above available stock.
- Enters payment: full, partial (due remains), or none.
- Submits. On approval:
  - stock reduces in the ledger (Sale movement),
  - the invoice number is finalized,
  - the customer due balance is updated,
  - the sale appears in dashboard and reports.
- A printable invoice (PDF) is available after approval.

### 4.5 Customer payment (due collection)
- For credit sales, a Payment Received entry is recorded against the customer (and optionally a specific invoice).
- After approval, the customer's due balance reduces and the cash/bank balance increases.
- Each customer has a ledger: invoices, payments, returns/credits, running balance.

### 4.6 Product return
- Return must be linked to the original sale (invoice) and cannot exceed the quantity sold.
- Entry fields: items, quantity, reason, and condition:
  - Good returns go back to sellable stock.
  - Damaged returns go to the damaged stock bucket (not sellable) and may be a loss or a claim to the supplier.
- Refund treatment: reduce customer due, cash refund, or credit note.
- On approval: stock movement is created, customer balance or cash is adjusted, and the return shows in history and the dashboard.

### 4.7 Stock adjustment
For breakage, shortage found in a physical count, or corrections. Always needs a reason and approval. It creates a positive or negative ledger entry, never an overwrite of the stock number.

### 4.8 Expense (separate section)
- Entry fields: date, expense category, amount, paid by (which partner/cash/bank), payee, note, receipt photo.
- Expense categories: rent, transport, labor/unloading, salary, utility, marketing, repair, miscellaneous, and others the admin defines.
- Manager entries are Pending until approved. Approved expenses reduce net profit.
- The expense page has full history with filters (date, category, user, status) and totals.
- Corrections are done by cancellation plus a new entry, so history stays intact.

### 4.9 Partner and profit workflow
- Admin records each partner: name, share percentage, capital invested.
- The app calculates profit for a chosen period:
  `Net profit = Sales − Cost of goods sold − Returns impact − Expenses`
- Each partner's profit share = `net profit × share %`.
- Partner withdrawals (drawings), extra capital, and dividends are recorded as entries.
- A partner statement shows: share, profit earned, withdrawn, and balance. Shareholders see their own and the overall summary in read-only mode.

### 4.10 Month closing
- At month end the admin reviews pending items and clears them.
- Admin closes the month. Nothing dated in that period can be created, edited or approved afterwards, unless the admin reopens it (logged).
- A closing snapshot (sales, stock value, expenses, profit) is saved for reporting.

---

## 5. Stock and Money Rules

### 5.1 Stock ledger
Current stock is never typed in or edited. It is calculated from approved movements.

| Movement type | Effect |
| --- | --- |
| Stock In | + sellable stock |
| Sale | − sellable stock |
| Sale Return (good) | + sellable stock |
| Sale Return (damaged) | + damaged stock |
| Adjustment | + or − with a reason |
| Reversal of a cancelled entry | opposite of the original |

`Current stock = sum of all APPROVED movements for the variant (and batch)`

Because every number can be traced to its movements, any stock figure can be explained.

### 5.2 Cost and profit method
- Recommended: weighted average cost per variant (simple and fair for this business). Batch-level cost can be used if the owners prefer exact batch profit.
- Each sale line stores the cost at the time of sale, so profit per sale stays correct even if prices change later.

### 5.3 Money flow
- Customer due = invoices − payments − credit notes.
- Supplier payable = stock-in value − payments made.
- Cash/bank balance is updated by customer payments, supplier payments, expenses, and partner transactions.

---

## 6. Dashboard Design

The dashboard has a date filter (today, this month, this year, custom) and shows approved data only (admin also sees the pending count).

| Section | Content |
| --- | --- |
| Sales overview | Total sales, number of invoices, trend chart, top products and categories |
| Stock overview | Stock quantity and value by category, low-stock list, damaged stock |
| Stock in | Purchases in the period, by supplier |
| Returns | Returned quantity and value, reasons, good vs damaged |
| Expenses | Total expenses, split by category, trend chart |
| Profit | Gross profit, expenses, net profit |
| Receivables and payables | Customer dues (with top debtors), supplier payables |
| Partners | Share and profit per partner (visible to admin and shareholders) |
| Pending approvals | Count and quick links (admin only); own pending/rejected (manager) |
| Recent activity | Latest approved entries |

Shareholders see the same dashboard with no action buttons.

---

## 7. Pages and Navigation

| Menu | Admin | Manager | Shareholder |
| --- | --- | --- | --- |
| Dashboard | Yes | Yes | Yes |
| Products (categories, designs, variants) | Manage | View | View |
| Stock In | Manage | Create | View |
| Sales and invoices | Manage | Create | View |
| Customers and dues | Manage | Create/View | View |
| Returns | Manage | Create | View |
| Stock (current stock, ledger) | Manage | View | View |
| Expenses | Manage | Create | View |
| Suppliers and payables | Manage | View | View |
| Partners and profit | Manage | No | View |
| Pending approvals | Yes | My submissions | No |
| Reports and export | Yes | Limited | Yes |
| Audit log | Yes | No | No |
| Users and settings | Yes | No | No |

The first page is Login. After login the user goes straight to the dashboard. The layout is mobile friendly because managers will enter data from phones.

---

## 8. Database Design

Database: PostgreSQL. Main tables (simplified):

### Users and access
- `users`: id, name, email/username, password_hash, role (ADMIN, MANAGER, SHAREHOLDER), is_active, must_change_password, last_login
- `audit_logs`: id, user_id, action, entity, entity_id, before (JSON), after (JSON), ip, created_at

### Products
- `categories`: id, name, field_definitions (JSON: the custom fields of the category), is_active
- `products`: id, category_id, code, name, image, description
- `variants`: id, product_id, sku, attributes (JSON), base_unit, units_per_box, sqft_per_box, purchase_price, selling_price, low_stock_level
- `price_history`: id, variant_id, purchase_price, selling_price, effective_from, changed_by

### Parties
- `customers`: id, name, phone, address, opening_balance
- `suppliers`: id, name, phone, address, opening_balance

### Transactions (each has status, created_by, approved_by, approved_at, reject_reason)
- `stock_ins` and `stock_in_items`: supplier, date, batch/lot, quantity, unit cost, transport cost, paid amount
- `sales` and `sale_items`: invoice_no, customer, date, discount, total, paid amount, due; items store variant, batch, quantity, price, cost_at_sale
- `returns` and `return_items`: sale_id, reason, condition (GOOD, DAMAGED), quantity, refund type and amount
- `stock_adjustments`: variant, batch, quantity (+/−), reason
- `payments`: type (CUSTOMER_IN, SUPPLIER_OUT), party, amount, method (cash, bank, mobile banking), reference, date
- `expenses`: category_id, amount, date, paid_by, payee, note, receipt_url
- `expense_categories`: id, name

### Core ledger
- `stock_movements`: id, variant_id, batch, type (STOCK_IN, SALE, RETURN_GOOD, RETURN_DAMAGED, ADJUSTMENT, REVERSAL), quantity (+/−), bucket (SELLABLE, DAMAGED), source_type, source_id, date. Rows are created only when an entry is approved and are never edited.

### Partners
- `partners`: id, user_id (optional link), name, share_percent, capital
- `partner_transactions`: partner_id, type (CAPITAL_IN, WITHDRAWAL, DIVIDEND), amount, date, status

### Control
- `change_requests`: entity, entity_id, requested_by, proposed_change (JSON), status, decided_by, reason
- `period_locks`: month, locked_by, locked_at, snapshot (JSON)
- `settings`: business name, address, invoice prefix, currency, language, tax options

### Entity relationships (summary)

```text
categories 1─* products 1─* variants
variants   1─* stock_movements
suppliers  1─* stock_ins 1─* stock_in_items ──> variants
customers  1─* sales     1─* sale_items     ──> variants
sales      1─* returns   1─* return_items
customers/suppliers 1─* payments
expense_categories 1─* expenses
partners   1─* partner_transactions
users      1─* (created_by / approved_by on every transaction), audit_logs
```

---

## 9. Security Design

- No public registration. Only the admin creates accounts.
- Passwords are hashed (bcrypt or argon2). Strong password policy and forced change on first login.
- Role checks on the server for every request. Hiding a button is never the only protection.
- Session timeout, login attempt limits, and optional two-factor authentication for the admin.
- Soft delete only. Deletion marks a record inactive or cancelled, with a reversing entry where needed.
- Audit log of every create, edit, approval, rejection, login and permission change, with before and after values.
- Period locking protects closed months.
- HTTPS only, input validation, protection against SQL injection, XSS and CSRF.
- Daily automatic database backup with a tested restore, kept off the main server.
- Receipt and invoice files stored in private storage with access control.

---

## 10. Technology Stack

| Layer | Choice | Reason |
| --- | --- | --- |
| Framework | Next.js with TypeScript | Frontend and backend in one codebase |
| Database | PostgreSQL | Reliable, supports JSON fields and transactions |
| ORM | Prisma | Type-safe queries and migrations |
| Authentication | Auth.js (credentials) | Login only, role-based sessions |
| UI | Tailwind CSS and shadcn/ui | Clean, responsive dashboard |
| Charts | Recharts | Dashboard charts |
| Validation | Zod | Same rules on client and server |
| PDF and Excel | PDF library and SheetJS | Invoices and reports |
| Hosting | VPS, or Vercel with managed Postgres | With automatic backups |

**Important engineering rule:** stock-affecting approvals run inside a database transaction, so the approval, the ledger rows and the balance updates either all succeed or none do.

---

## 11. Suggested Project Structure

```text
/app
  /login
  /(dashboard)
    /dashboard
    /products
    /stock-in
    /sales
    /returns
    /stock
    /expenses
    /customers
    /suppliers
    /partners
    /approvals
    /reports
    /audit-log
    /users
/lib        (auth, permissions, ledger logic, calculations)
/prisma     (schema and migrations)
/components (tables, forms, charts)
```

A central permissions module defines what each role can do, and every server action checks it.

---

## 12. Reports and Export

- Sales report (by date, customer, category, product)
- Stock report (current stock, stock ledger per variant, damaged stock)
- Stock in report (by supplier and batch)
- Return report
- Expense report (by category and period)
- Profit and loss (monthly and yearly)
- Customer due and supplier payable statements
- Partner statement
- All exportable to Excel and PDF

---

## 13. Additional Features Recommended

- Customer dues and partial payments
- Supplier payable tracking
- Batch/lot tracking on stock in and sale
- Damaged stock bucket
- Low-stock alerts
- Month closing and date lock
- Bangla and English language support, BDT formatting
- Quotations (later phase)
- SMS or WhatsApp invoice sharing (later phase)
- Multiple godown/warehouse support (later phase, if needed)

---

## 14. Delivery Plan

| Phase | Scope | Result |
| --- | --- | --- |
| 1 | Project setup, login, roles, user management, categories, products, variants | Users can log in and the catalog is ready |
| 2 | Stock in, sales, returns, adjustments, approval workflow, stock ledger | Core operations work with approval |
| 3 | Expenses, customers and dues, suppliers and payables, partners and profit | Full money tracking |
| 4 | Dashboard, reports, export, audit log, month closing, polish and testing | Production-ready system |

Each phase ends with testing and a short review before the next phase starts.

---

## 15. Testing and Quality

- Unit tests for the ledger, stock calculation and profit formulas.
- Permission tests: a manager and a shareholder must be blocked from every action they should not do.
- Workflow tests for pending, approve and reject on every entry type.
- Test with real sample data before go-live.
- Backup and restore test before launch.

---

## 16. Open Questions and Assumptions

Please confirm these so the design can be finalised.

- Credit sales: do customers buy on credit? (Assumed yes, with partial payments.)
- Units: do you sell by box, by sq ft, or both? (Assumed both, with conversion.)
- Profit sharing: strictly by share percentage? (Assumed yes.)
- Cost method: weighted average cost is assumed.
- Warehouses: one location is assumed.
- Language: English first, Bangla as an option.
- Invoice: a simple printable invoice with business name and logo is assumed. Tax/VAT is optional.
- Manager price changes: can a manager change the selling price on a sale? (Assumed yes, but the admin sees any discount during approval.)

---

## 17. Summary

The system is a login-only, role-based accounting app. Managers enter data, the admin approves it, and only approved data reaches stock, the dashboard and reports. Stock and money are tracked through an unchangeable ledger, so every sale, stock-in, return and expense has a complete history. Shareholders get a read-only view of everything. With dues, batches, partner profit tracking, audit logs and month locking, the system gives all partners trust in the numbers.

---

## 18. Google Sheets Backup Sync

The system keeps two copies of the data: the PostgreSQL database (the real, working data) and a Google Sheet (an automatic, readable backup copy).

### How it works
- The admin creates one Google Sheet and shares it with the app's service account (a robot account for the Google Sheets API).
- When an entry is approved, the app saves a sync job. A background worker then adds the row to the matching tab of the sheet.
- Pending and rejected entries are never sent, so the sheet always matches the dashboard.
- Cancelled or corrected records are added as new reversing rows with a status column. Existing rows are not overwritten, so the sheet keeps full history like the ledger.
- Each row has the record ID, date, entered by, approved by, and approval time.

### Tabs in the sheet

| Tab | Content |
| --- | --- |
| Sales | Invoice header: customer, total, paid, due |
| Sale Items | Each product line sold, with batch and price |
| Stock In | Purchases from the factory, with batch |
| Stock Movements | The full stock ledger |
| Returns | Returned items, reason, good or damaged |
| Expenses | Every expense with category and payer |
| Customer Payments | Money received from customers |
| Supplier Payments | Money paid to the factory |
| Partner Transactions | Capital, withdrawals, dividends |
| Daily Stock Summary | Stock by variant at the end of each day |

### Rules
- One-way sync only (app to sheet). The database is the single source of truth. Manual edits in the sheet are never read back.
- The sheet is shared view-only with partners. Only the admin has edit access, and it must never be set to "anyone with the link".
- Each job uses the record ID, so retries never create duplicate rows.
- If Google is slow or unavailable, jobs wait in the queue and retry automatically.
- The sheet is an extra copy for viewing and your own pivot tables. It does not replace the regular database backups.

### Admin sync screen
- Shows last sync time, pending jobs, and failed jobs with the error.
- Has a **Retry** button for failed jobs.
- Has a **Rebuild sheet** button that rewrites the whole sheet from the database if the sheet is damaged or changed by mistake.

### Database additions
- `sync_jobs`: id, entity, entity_id, tab, status (PENDING, DONE, FAILED), attempts, last_error, created_at, done_at
- `sync_settings`: spreadsheet_id, tab mapping, is_enabled

**Build phase:** Phase 4, after the approval workflow is stable.  
**Open choice:** one sheet file for everything, or a new sheet file for each year (recommended if data grows large).
