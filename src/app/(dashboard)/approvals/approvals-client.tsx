"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { authRedirectFor } from "@/lib/auth-redirect";
import { CheckCircle2, Clock, Pencil, ShieldAlert, X, XCircle } from "lucide-react";
import {
  batchApproveChangeRequestsAction,
  decideCatalogChangeRequestAction,
  resubmitCatalogChangeRequestAction,
} from "@/app/(dashboard)/products/actions";
import { formatCurrency, formatDateTime } from "@/lib/format";
import {
  FieldDefinitionBuilder,
  serializeFields,
  toEditableFields,
  type CategoryFieldDef,
  type EditableCategoryField,
} from "@/components/field-definition-builder";

export interface FieldChange {
  key: string;
  label: string;
  from: string;
  to: string;
}

export interface ChangeRequestRow {
  id: string;
  entity: string;
  entityId: string | null;
  proposedChange: {
    operation?: string;
    summary?: string;
    targetLabel?: string;
    description?: string;
    /** Omitted by the server for roles that may not see cost prices. */
    purchasePrice?: number | string;
    /** false when a Manager left the purchase price blank on a new variant (Admin must set it). */
    purchasePriceProvided?: boolean;
    sellingPrice?: number | string;
    unitsPerBox?: number | string;
    sqftPerBox?: number | string;
    lowStockLevel?: number | string;
    sku?: string;
    code?: string;
    name?: string;
    categoryId?: string;
    productId?: string;
    variantId?: string;
    fieldDefinitions?: CategoryFieldDef[];
    attributes?: Record<string, string>;
  };
  /** For UPDATE requests: each field the request changes, from the value it was made against. */
  changes: FieldChange[];
  /** For variant requests: the category's current custom fields (resubmit form). */
  categoryFields: CategoryFieldDef[];
  reason: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  requestedByName: string;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
}

export function ApprovalsClient({
  requests,
  isAdmin,
  canViewCost,
  currency,
}: {
  requests: ChangeRequestRow[];
  isAdmin: boolean;
  canViewCost: boolean;
  currency: "BDT" | "USD";
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Admin single & batch approval state (A3)
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchNote, setBatchNote] = useState("");

  // Mobile-friendly Decision Modal state (N13 fix)
  const [decisionModal, setDecisionModal] = useState<{
    request: ChangeRequestRow;
    decision: "APPROVED" | "REJECTED";
  } | null>(null);
  const [decisionNote, setDecisionNote] = useState("");
  const [purchaseOverride, setPurchaseOverride] = useState("");

  // Manager Edit & Resubmit modal (A2)
  const [resubmitTarget, setResubmitTarget] = useState<ChangeRequestRow | null>(null);
  const [resubmitFields, setResubmitFields] = useState<EditableCategoryField[]>([]);

  function openResubmit(req: ChangeRequestRow) {
    setError(null);
    setResubmitFields(toEditableFields(req.proposedChange.fieldDefinitions ?? []));
    setResubmitTarget(req);
  }

  const pendingRequests = useMemo(
    () => requests.filter((r) => r.status === "PENDING"),
    [requests]
  );

  const allPendingSelected =
    pendingRequests.length > 0 && pendingRequests.every((r) => selectedIds.includes(r.id));

  function toggleSelect(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function toggleSelectAllPending() {
    if (allPendingSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(pendingRequests.map((r) => r.id));
    }
  }

  async function handleDecisionSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!decisionModal) return;

    const { request, decision } = decisionModal;
    if (decision === "REJECTED" && decisionNote.trim().length < 3) {
      setError("A written rejection reason (at least 3 characters) is mandatory.");
      return;
    }

    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await decideCatalogChangeRequestAction(request.id, decision, decisionNote, {
        purchasePrice: purchaseOverride,
      });
      if (!res.ok) {
        const authPath = authRedirectFor(res);
        if (authPath) {
          router.push(authPath);
          return;
        }
        setError(res.error ?? "Failed to record decision.");
        return;
      }

      setDecisionModal(null);
      setDecisionNote("");
      setSelectedIds((prev) => prev.filter((id) => id !== request.id));
      setNotice(
        decision === "APPROVED"
          ? "Change request approved and applied inside one transaction."
          : "Change request rejected with reason logged."
      );
      router.refresh();
    } catch {
      setError("Request failed. Please check your session or reload the page.");
    } finally {
      setBusy(false);
    }
  }

  async function handleBatchApproveSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (selectedIds.length === 0) return;

    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await batchApproveChangeRequestsAction(selectedIds, batchNote);
      const authPath = authRedirectFor(res);
      if (authPath) {
        router.push(authPath);
        return;
      }

      setBatchModalOpen(false);
      setBatchNote("");
      setSelectedIds([]);

      if (res.failed.length > 0 && res.approvedCount > 0) {
        setNotice(
          `Approved ${res.approvedCount} request(s). ${res.failed.length} failed: ${res.failed[0]?.error}`
        );
      } else if (res.failed.length > 0) {
        setError(res.error ?? res.failed[0]?.error ?? "Batch approval failed.");
      } else {
        setNotice(`Batch approved ${res.approvedCount} pending request(s).`);
      }
      router.refresh();
    } catch {
      setError("Batch approval failed. Please check your session or reload the page.");
    } finally {
      setBusy(false);
    }
  }

  async function handleResubmitSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!resubmitTarget) return;

    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const fd = new FormData(event.currentTarget);
      const op = resubmitTarget.proposedChange.operation;
      if (op === "CREATE_CATEGORY" || op === "UPDATE_CATEGORY") {
        fd.set("fieldDefinitionsJson", JSON.stringify(serializeFields(resubmitFields)));
      }
      const res = await resubmitCatalogChangeRequestAction(resubmitTarget.id, fd);
      if (!res.ok) {
        const authPath = authRedirectFor(res);
        if (authPath) {
          router.push(authPath);
          return;
        }
        setError(res.error ?? "Failed to resubmit request.");
        return;
      }

      setResubmitTarget(null);
      setNotice("Request edited and resubmitted as PENDING for Admin review.");
      router.refresh();
    } catch {
      setError("Resubmit failed. Please check your session or reload the page.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
        <strong>Catalog &amp; price change requests.</strong> Approval applies only the fields a request
        changes; if someone changed the same field after the request was made, approval is refused so it
        can be rejected and resubmitted against the current values.
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          {notice}
        </div>
      )}

      {/* Admin Batch Selection Bar (A3) */}
      {isAdmin && pendingRequests.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-2xs">
          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
            <input
              type="checkbox"
              checked={allPendingSelected}
              onChange={toggleSelectAllPending}
            />
            Select all pending ({pendingRequests.length})
          </label>
          {selectedIds.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setError(null);
                setBatchNote("");
                setBatchModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Approve Selected ({selectedIds.length})
            </button>
          )}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
        {requests.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            {isAdmin
              ? "No catalog change requests match the selected filters."
              : "No submissions match the selected filters."}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {requests.map((req) => (
              <div key={req.id} className="flex flex-col gap-3 p-5 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex items-start gap-3">
                  {isAdmin && req.status === "PENDING" && (
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(req.id)}
                      onChange={() => toggleSelect(req.id)}
                      aria-label={`Select request ${req.id}`}
                      className="mt-1"
                    />
                  )}
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          req.status === "PENDING"
                            ? "bg-amber-100 text-amber-900"
                            : req.status === "APPROVED"
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-red-100 text-red-800"
                        }`}
                      >
                        {req.status === "PENDING" && <Clock className="h-3 w-3" />}
                        {req.status === "APPROVED" && <CheckCircle2 className="h-3 w-3" />}
                        {req.status === "REJECTED" && <XCircle className="h-3 w-3" />}
                        {req.status}
                      </span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                        {req.proposedChange.operation ?? req.entity}
                      </span>
                      {req.proposedChange.targetLabel && (
                        <span className="text-xs font-semibold text-slate-900">
                          {req.proposedChange.targetLabel}
                        </span>
                      )}
                    </div>

                    <p className="text-sm font-medium text-slate-900">
                      {req.proposedChange.summary ?? "Catalog update"}
                    </p>

                    {req.changes.length > 0 ? (
                      <ul className="space-y-0.5 text-xs text-slate-700">
                        {req.changes.map((c) => (
                          <li key={c.key}>
                            <span className="font-medium">{c.label}:</span>{" "}
                            <span className="text-slate-500 line-through">{c.from || "—"}</span> →{" "}
                            <span className="font-semibold text-slate-900">{c.to || "—"}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (req.proposedChange.purchasePrice !== undefined ||
                      req.proposedChange.sellingPrice !== undefined) && (
                      <p className="text-xs text-slate-700">
                        Proposed Prices:{" "}
                        {req.proposedChange.purchasePrice !== undefined &&
                          (req.proposedChange.purchasePriceProvided === false
                            ? "Purchase: not provided (Admin must set it) "
                            : `Purchase ${formatCurrency(req.proposedChange.purchasePrice, currency)} `)}
                        {req.proposedChange.sellingPrice !== undefined &&
                          `• Selling ${formatCurrency(req.proposedChange.sellingPrice, currency)}`}
                      </p>
                    )}

                    <p className="text-xs text-slate-600">
                      <strong>Reason:</strong> {req.reason}
                    </p>

                    <p className="text-[11px] text-slate-500">
                      Requested by <strong>{req.requestedByName}</strong> on {formatDateTime(req.createdAt)}
                      {req.decidedByName && req.decidedAt && (
                        <span>
                          {" "}
                          • Decided by <strong>{req.decidedByName}</strong> on {formatDateTime(req.decidedAt)}
                        </span>
                      )}
                    </p>

                    {req.decisionNote && (
                      <p className="rounded-md bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700">
                        <strong>Admin note:</strong> {req.decisionNote}
                      </p>
                    )}
                  </div>
                </div>

                {isAdmin && req.status === "PENDING" && (
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setError(null);
                        setDecisionNote("");
                        setPurchaseOverride("");
                        setDecisionModal({ request: req, decision: "APPROVED" });
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setError(null);
                        setDecisionNote("");
                        setDecisionModal({ request: req, decision: "REJECTED" });
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-60"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Reject
                    </button>
                  </div>
                )}

                {/* Manager Edit & Resubmit on REJECTED requests (A2) */}
                {!isAdmin && req.status === "REJECTED" && (
                  <div className="flex shrink-0 items-center">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => openResubmit(req)}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Edit &amp; Resubmit
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Single Approve / Reject Modal */}
      {isAdmin && decisionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {decisionModal.decision === "APPROVED" ? "Approve Request" : "Reject Request"}
                </h3>
                <p className="text-xs text-slate-500">
                  {decisionModal.request.proposedChange.summary ?? decisionModal.request.entity}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDecisionModal(null)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
                aria-label="Close decision modal"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleDecisionSubmit} className="space-y-4">
              {decisionModal.decision === "APPROVED" &&
                decisionModal.request.proposedChange.operation === "CREATE_VARIANT" &&
                decisionModal.request.proposedChange.purchasePriceProvided === false && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Purchase price per box ({currency}) * <span className="font-normal text-slate-500">(the Manager left it blank)</span>
                    </label>
                    <input
                      required
                      inputMode="decimal"
                      value={purchaseOverride}
                      onChange={(e) => setPurchaseOverride(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                )}
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  {decisionModal.decision === "REJECTED"
                    ? "Rejection Reason (mandatory, min 3 chars) *"
                    : "Approval Note (optional)"}
                </label>
                <textarea
                  rows={3}
                  required={decisionModal.decision === "REJECTED"}
                  minLength={decisionModal.decision === "REJECTED" ? 3 : undefined}
                  value={decisionNote}
                  onChange={(e) => setDecisionNote(e.target.value)}
                  placeholder={
                    decisionModal.decision === "REJECTED"
                      ? "Explain why this request is rejected so the Manager can fix and resubmit..."
                      : "Optional note for the audit log..."
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDecisionModal(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className={`rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-60 ${
                    decisionModal.decision === "APPROVED"
                      ? "bg-emerald-700 hover:bg-emerald-800"
                      : "bg-red-600 hover:bg-red-700"
                  }`}
                >
                  {busy
                    ? "Processing..."
                    : decisionModal.decision === "APPROVED"
                      ? "Confirm Approval"
                      : "Confirm Rejection"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Admin Batch Approve Modal (A3) */}
      {isAdmin && batchModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Approve {selectedIds.length} Selected Request(s)
              </h3>
              <button
                type="button"
                onClick={() => setBatchModalOpen(false)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleBatchApproveSubmit} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Batch Approval Note (optional)
                </label>
                <textarea
                  rows={2}
                  value={batchNote}
                  onChange={(e) => setBatchNote(e.target.value)}
                  placeholder="Optional note applied to all selected approvals..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setBatchModalOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
                >
                  {busy ? "Approving..." : `Confirm Approve (${selectedIds.length})`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manager Edit & Resubmit Modal (A2) */}
      {!isAdmin && resubmitTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">Edit &amp; Resubmit Request</h3>
                <p className="text-xs text-slate-500">
                  {resubmitTarget.proposedChange.operation ?? resubmitTarget.entity}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setResubmitTarget(null)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {resubmitTarget.decisionNote && (
              <div className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                <strong>Rejection Reason:</strong> {resubmitTarget.decisionNote}
              </div>
            )}

            <form onSubmit={handleResubmitSubmit} className="space-y-4">
              {(resubmitTarget.proposedChange.operation === "CREATE_CATEGORY" ||
                resubmitTarget.proposedChange.operation === "UPDATE_CATEGORY") && (
                <>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Category Name *</label>
                    <input
                      name="name"
                      required
                      defaultValue={resubmitTarget.proposedChange.name ?? ""}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Description</label>
                    <input
                      name="description"
                      defaultValue={resubmitTarget.proposedChange.description ?? ""}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <FieldDefinitionBuilder fields={resubmitFields} onChange={setResubmitFields} />
                </>
              )}

              {(resubmitTarget.proposedChange.operation === "CREATE_PRODUCT" ||
                resubmitTarget.proposedChange.operation === "UPDATE_PRODUCT") && (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">Design Code *</label>
                      <input
                        name="code"
                        required
                        defaultValue={resubmitTarget.proposedChange.code ?? ""}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">Design Name *</label>
                      <input
                        name="name"
                        required
                        defaultValue={resubmitTarget.proposedChange.name ?? ""}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Description</label>
                    <input
                      name="description"
                      defaultValue={resubmitTarget.proposedChange.description ?? ""}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                </>
              )}

              {(resubmitTarget.proposedChange.operation === "CREATE_VARIANT" ||
                resubmitTarget.proposedChange.operation === "UPDATE_VARIANT") && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">SKU *</label>
                    <input
                      name="sku"
                      required
                      defaultValue={resubmitTarget.proposedChange.sku ?? ""}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Low Stock (Boxes)</label>
                    <input
                      name="lowStockLevel"
                      type="number"
                      step="1"
                      min="0"
                      defaultValue={resubmitTarget.proposedChange.lowStockLevel ?? 10}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Pieces per Box *</label>
                    <input
                      name="unitsPerBox"
                      type="number"
                      step="1"
                      min="1"
                      required
                      defaultValue={resubmitTarget.proposedChange.unitsPerBox ?? 10}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Sq Ft per Box *</label>
                    <input
                      name="sqftPerBox"
                      type="number"
                      step="0.0001"
                      min="0.0001"
                      required
                      defaultValue={resubmitTarget.proposedChange.sqftPerBox ?? 1}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  {canViewCost && (
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Purchase / Box ({currency}) *
                      </label>
                      <input
                        name="purchasePrice"
                        type="number"
                        step="0.01"
                        min="0"
                        required
                        defaultValue={resubmitTarget.proposedChange.purchasePrice ?? 0}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                  )}
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Selling / Box ({currency}) *
                    </label>
                    <input
                      name="sellingPrice"
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      defaultValue={resubmitTarget.proposedChange.sellingPrice ?? 1}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  {resubmitTarget.categoryFields.map((field) => (
                    <div key={field.key}>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        {field.label}
                        {field.required ? " *" : ""}
                      </label>
                      <input
                        name={`attr_${field.key}`}
                        type={field.type === "number" ? "number" : "text"}
                        step={field.type === "number" ? "any" : undefined}
                        required={Boolean(field.required)}
                        defaultValue={resubmitTarget.proposedChange.attributes?.[field.key] ?? ""}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                  ))}
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Updated Reason *</label>
                <textarea
                  name="reason"
                  required
                  rows={2}
                  defaultValue={resubmitTarget.reason}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResubmitTarget(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  {busy ? "Resubmitting..." : "Resubmit as Pending"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
