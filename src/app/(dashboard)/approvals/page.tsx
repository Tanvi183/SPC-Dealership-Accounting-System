import Link from "next/link";
import type { ChangeRequestStatus, Prisma } from "@prisma/client";
import { requirePageRole } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import {
  businessDateRange,
  businessDayStart,
  isValidDateKey,
} from "@/lib/business-time";
import { getBusinessTimeZone } from "@/lib/settings";
import { PageHeader } from "@/components/page-header";
import { LoadErrorBanner } from "@/components/load-error-banner";
import { hasPermission } from "@/lib/permissions";
import {
  UPDATE_KEYS,
  changedKeys,
  normalizeFieldValue,
  readFieldDefinitions,
  type CategoryFieldDef,
} from "@/lib/catalog/change-requests";
import {
  ApprovalsClient,
  type ChangeRequestRow,
  type FieldChange,
} from "./approvals-client";
import { PendingCustomers } from "./pending-customers";
import { EntryChangeRequests } from "./entry-change-requests";
import { PendingEntries, type PendingEntryView } from "./pending-entries";
import { ENTRY_ROUTES, listPendingEntries } from "@/lib/entries/pending";
import { toBusinessDateKey } from "@/lib/business-time";
import { DatePicker } from "@/components/ui/date-picker";

const PAGE_SIZE = 50;

const FIELD_LABELS: Record<string, string> = {
  sku: "SKU",
  unitsPerBox: "Pieces per box",
  sqftPerBox: "Sq ft per box",
  purchasePrice: "Purchase price",
  sellingPrice: "Selling price",
  lowStockLevel: "Low stock alert (sq ft, or pieces without coverage)",
  attributes: "Attributes",
  categoryId: "Category",
  code: "Code",
  name: "Name",
  description: "Description",
  fieldDefinitions: "Custom fields",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function displayValue(
  key: string,
  value: unknown,
  categoryNames: Map<string, string>,
): string {
  if (key === "categoryId")
    return categoryNames.get(String(value ?? "")) ?? String(value ?? "");
  if (key === "fieldDefinitions") {
    return readFieldDefinitions(value)
      .map(
        (f) =>
          `${f.label}${f.type === "number" ? " (number)" : ""}${f.required ? " *" : ""}`,
      )
      .join(", ");
  }
  if (key === "attributes" && isRecord(value)) {
    return Object.entries(value)
      .filter(([, v]) => v !== "" && v !== null && v !== undefined)
      .map(([k, v]) => `${k}: ${String(v)}`)
      .join(", ");
  }
  return normalizeFieldValue(key, value);
}

export default async function ApprovalsPage({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string;
    entity?: string;
    requestedById?: string;
    from?: string;
    to?: string;
    page?: string;
  }>;
}) {
  const session = await requirePageRole(["ADMIN", "MANAGER"]);
  const isAdmin = session.user.role === "ADMIN";
  // Managers never receive cost prices, not even the ones inside their own requests.
  const canViewCost = hasPermission(session.user.role, "catalog:view_cost");
  const params = await searchParams;
  const page = Math.max(1, Math.floor(Number(params.page) || 1));

  const statusFilter: ChangeRequestStatus | undefined =
    params.status === "PENDING" ||
    params.status === "APPROVED" ||
    params.status === "REJECTED"
      ? params.status
      : undefined;
  const entityFilter =
    params.entity === "Category" ||
    params.entity === "Product" ||
    params.entity === "Variant"
      ? params.entity
      : "";
  const requestedByFilter = isAdmin
    ? params.requestedById?.trim() || ""
    : session.user.id;
  const fromDate = params.from?.trim() || "";
  const toDate = params.to?.trim() || "";

  // Date filters are whole business-local days (e.g. Asia/Dhaka), not UTC days.
  const timeZone = await getBusinessTimeZone();
  const createdAtFilter: Prisma.DateTimeFilter = {};
  if (fromDate && isValidDateKey(fromDate)) {
    createdAtFilter.gte = businessDayStart(fromDate, timeZone);
  }
  if (toDate && isValidDateKey(toDate)) {
    createdAtFilter.lt = businessDateRange(
      toDate,
      toDate,
      timeZone,
    ).endExclusive;
  }

  const where: Prisma.ChangeRequestWhereInput = {
    ...(isAdmin
      ? requestedByFilter
        ? { requestedById: requestedByFilter }
        : {}
      : { requestedById: session.user.id }),
    ...(statusFilter ? { status: statusFilter } : {}),
    ...(entityFilter ? { entity: entityFilter } : {}),
    ...(Object.keys(createdAtFilter).length > 0
      ? { createdAt: createdAtFilter }
      : {}),
  };

  let requests: ChangeRequestRow[] = [];
  let currency: "BDT" | "USD" = "BDT";
  let requestors: Array<{ id: string; name: string; role: string }> = [];
  let totalCount = 0;

  let loadError = false;
  let pendingEntries: PendingEntryView[] = [];
  try {
    const entryRows = await listPendingEntries(isAdmin ? {} : { createdById: session.user.id, includeRejected: true });
    pendingEntries = entryRows.map((e) => ({
      type: e.type,
      typeLabel: ENTRY_ROUTES[e.type].label,
      id: e.id,
      href: ENTRY_ROUTES[e.type].href(e.id),
      entryDate: toBusinessDateKey(e.entryDate, timeZone),
      createdBy: e.createdBy,
      summary: e.summary,
      status: e.status,
      rejectReason: e.rejectReason,
    }));
    const [dbRequests, dbCount, dbSetting, dbUsers, dbCategories] =
      await Promise.all([
        prisma.changeRequest.findMany({
          where,
          orderBy: [{ status: "asc" }, { createdAt: "desc" }],
          skip: (page - 1) * PAGE_SIZE,
          take: PAGE_SIZE,
          include: {
            requestedBy: { select: { name: true } },
            decidedBy: { select: { name: true } },
          },
        }),
        prisma.changeRequest.count({ where }),
        prisma.setting.findUnique({
          where: { id: "default" },
          select: { currency: true },
        }),
        isAdmin
          ? prisma.user.findMany({
              where: { role: { in: ["MANAGER", "ADMIN"] } },
              orderBy: { name: "asc" },
              select: { id: true, name: true, role: true },
            })
          : Promise.resolve([]),
        prisma.category.findMany({ select: { id: true, name: true } }),
      ]);
    totalCount = dbCount;
    const categoryNames = new Map(dbCategories.map((c) => [c.id, c.name]));

    // Current custom fields of the category behind each variant request (for the resubmit form).
    const proposals = dbRequests.map((r) =>
      isRecord(r.proposedChange) ? r.proposedChange : {},
    );
    const productIds = new Set<string>();
    const variantIds = new Set<string>();
    dbRequests.forEach((r, i) => {
      const p = proposals[i];
      if (p.operation === "CREATE_VARIANT" && typeof p.productId === "string")
        productIds.add(p.productId);
      if (p.operation === "UPDATE_VARIANT")
        variantIds.add(String(p.variantId ?? r.entityId ?? ""));
    });
    const [fieldProducts, fieldVariants] = await Promise.all([
      productIds.size > 0
        ? prisma.product.findMany({
            where: { id: { in: [...productIds] } },
            select: {
              id: true,
              category: { select: { fieldDefinitions: true } },
            },
          })
        : Promise.resolve([]),
      variantIds.size > 0
        ? prisma.variant.findMany({
            where: { id: { in: [...variantIds] } },
            select: {
              id: true,
              product: {
                select: { category: { select: { fieldDefinitions: true } } },
              },
            },
          })
        : Promise.resolve([]),
    ]);
    const productFields = new Map(
      fieldProducts.map((p) => [
        p.id,
        readFieldDefinitions(p.category.fieldDefinitions),
      ]),
    );
    const variantFields = new Map(
      fieldVariants.map((v) => [
        v.id,
        readFieldDefinitions(v.product.category.fieldDefinitions),
      ]),
    );

    if (dbSetting?.currency === "USD") {
      currency = "USD";
    }
    requestors = dbUsers;

    requests = dbRequests.map((r, i) => {
      const { base: rawBase, ...proposed } = proposals[i];
      const base = isRecord(rawBase) ? rawBase : undefined;
      const op = String(proposed.operation ?? "");
      if (!canViewCost) {
        delete proposed.purchasePrice;
        delete proposed.purchasePriceProvided;
      }

      const updateKeys: readonly string[] =
        op === "UPDATE_CATEGORY" ||
        op === "UPDATE_PRODUCT" ||
        op === "UPDATE_VARIANT"
          ? UPDATE_KEYS[op]
          : [];
      const changes: FieldChange[] = base
        ? changedKeys(updateKeys, proposed, base)
            .filter((key) => canViewCost || key !== "purchasePrice")
            .map((key) => ({
              key,
              label: FIELD_LABELS[key] ?? key,
              from: displayValue(key, base[key], categoryNames),
              to: displayValue(key, proposed[key], categoryNames),
            }))
        : [];

      let categoryFields: CategoryFieldDef[] = [];
      if (op === "CREATE_VARIANT")
        categoryFields =
          productFields.get(String(proposed.productId ?? "")) ?? [];
      if (op === "UPDATE_VARIANT") {
        categoryFields =
          variantFields.get(String(proposed.variantId ?? r.entityId ?? "")) ??
          [];
      }

      return {
        id: r.id,
        entity: r.entity,
        entityId: r.entityId,
        proposedChange: proposed as ChangeRequestRow["proposedChange"],
        changes,
        categoryFields,
        reason: r.reason,
        status: r.status,
        requestedByName: r.requestedBy.name,
        decidedByName: r.decidedBy?.name ?? null,
        decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
        decisionNote: r.decisionNote,
        createdAt: r.createdAt.toISOString(),
      };
    });
  } catch (error) {
    loadError = true;
    console.error("Failed to load approval requests:", error);
    requests = [];
  }

  function pageHref(target: number): string {
    const qs = new URLSearchParams();
    if (statusFilter) qs.set("status", statusFilter);
    if (entityFilter) qs.set("entity", entityFilter);
    if (isAdmin && requestedByFilter)
      qs.set("requestedById", requestedByFilter);
    if (fromDate) qs.set("from", fromDate);
    if (toDate) qs.set("to", toDate);
    if (target > 1) qs.set("page", String(target));
    const q = qs.toString();
    return q ? `/approvals?${q}` : "/approvals";
  }

  const hasActiveFilters = Boolean(
    statusFilter ||
    entityFilter ||
    (isAdmin && requestedByFilter) ||
    fromDate ||
    toDate,
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={isAdmin ? "Pending Approvals" : "My Submissions"}
        description={
          isAdmin
            ? "Review, filter, batch-approve, or reject Manager requests. Every decision runs inside one transaction and is logged."
            : "Track your submitted requests, review rejection reasons, and edit & resubmit rejected entries."
        }
      />
      {loadError && <LoadErrorBanner what="approval requests" />}

      <PendingEntries rows={pendingEntries} isAdmin={isAdmin} />

      <PendingCustomers isAdmin={isAdmin} userId={session.user.id} />

      <EntryChangeRequests isAdmin={isAdmin} userId={session.user.id} />

      <h2 className="pt-2 text-base font-semibold text-slate-900">Catalog change requests</h2>

      {/* Filter Bar (A3) */}
      <form
        method="GET"
        action="/approvals"
        className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:grid-cols-2 lg:grid-cols-6"
      >
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">
            Status
          </label>
          <select
            name="status"
            defaultValue={statusFilter ?? ""}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="">All statuses</option>
            <option value="PENDING">Pending</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
          </select>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">
            Type / Entity
          </label>
          <select
            name="entity"
            defaultValue={entityFilter}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="">All types</option>
            <option value="Category">Category</option>
            <option value="Product">Product / Design</option>
            <option value="Variant">Product item</option>
          </select>
        </div>

        {isAdmin && (
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Manager / Actor
            </label>
            <select
              name="requestedById"
              defaultValue={requestedByFilter}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value="">All submitters</option>
              {requestors.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.role})
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">
            From Date
          </label>
          <DatePicker name="from" defaultValue={fromDate} placeholder="Any date" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900" />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">
            To Date
          </label>
          <DatePicker name="to" defaultValue={toDate} placeholder="Any date" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900" />
        </div>

        <div className="flex items-end gap-2">
          <button
            type="submit"
            className="rounded-lg bg-slate-900 px-4 py-1.5 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Filter
          </button>
          {hasActiveFilters && (
            <Link
              href="/approvals"
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Reset
            </Link>
          )}
        </div>
      </form>

      <ApprovalsClient
        requests={requests}
        isAdmin={isAdmin}
        canViewCost={canViewCost}
        currency={currency}
      />

      {totalCount > PAGE_SIZE && (
        <nav
          className="flex items-center justify-between text-sm text-slate-600"
          aria-label="Pagination"
        >
          <span>
            Showing {(page - 1) * PAGE_SIZE + 1}–
            {Math.min(page * PAGE_SIZE, totalCount)} of {totalCount}
          </span>
          <div className="flex gap-2">
            {page > 1 && (
              <Link
                href={pageHref(page - 1)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 font-medium hover:bg-slate-50"
              >
                Previous
              </Link>
            )}
            {page * PAGE_SIZE < totalCount && (
              <Link
                href={pageHref(page + 1)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 font-medium hover:bg-slate-50"
              >
                Next
              </Link>
            )}
          </div>
        </nav>
      )}
    </div>
  );
}
