"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ChevronDown, Clock, Loader2, PackageSearch, Search, X } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";
import { piecesToSqft, usesSqft } from "@/components/sqft-badge";
import type { StockLookupResponse, StockLookupResult, StockStatus } from "@/lib/stock-lookup";

const RECENT_KEY = "spc.stockLookup.recent";
const MAX_RECENT = 6;
const DEBOUNCE_MS = 250;

const STATUS_STYLE: Record<StockStatus, { label: string; badge: string; dot: string }> = {
  IN_STOCK: { label: "In stock", badge: "bg-emerald-50 text-emerald-700 ring-emerald-200", dot: "bg-emerald-500" },
  LOW: { label: "Low stock", badge: "bg-amber-50 text-amber-800 ring-amber-200", dot: "bg-amber-500" },
  OUT: { label: "Out of stock", badge: "bg-red-50 text-red-700 ring-red-200", dot: "bg-red-500" },
};

function readRecent(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string").slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

function ResultCard({
  item,
  currency,
  expanded,
}: {
  item: StockLookupResult;
  currency: "BDT" | "USD";
  expanded: boolean;
}) {
  const status = STATUS_STYLE[item.status];
  const piecesPerBox = Number(item.unitsPerBox);
  const namedBatches = item.batches.filter((b) => b.batch !== "");
  const size = { unitsPerBox: piecesPerBox, sqftPerBox: Number(item.sqftPerBox) };
  const sqft = usesSqft(size) ? piecesToSqft(Number(item.available), size) : null;

  return (
    <li className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-slate-900 px-2 py-0.5 font-mono text-xs font-semibold text-white">
              {item.productCode}
            </span>
            {item.sku !== item.productCode && <span className="font-mono text-xs text-slate-500">{item.sku}</span>}
            <span className="text-xs text-slate-400">{item.categoryName}</span>
          </div>
          <h3 className="mt-1.5 text-base font-semibold text-slate-900">{item.productName}</h3>
          {item.attributes && <p className="text-sm text-slate-500">{item.attributes}</p>}
        </div>
        <span
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset",
            status.badge
          )}
        >
          <span className={cn("h-1.5 w-1.5 rounded-full", status.dot)} aria-hidden="true" />
          {status.label}
        </span>
      </div>

      <dl className={cn("mt-4 grid grid-cols-2 gap-4 border-t border-slate-100 pt-4", sqft !== null && "sm:grid-cols-3")}>
        <div>
          <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">Available</dt>
          <dd className="mt-0.5 text-2xl font-semibold tabular-nums text-slate-900">
            {item.availableLabel}
          </dd>
          <dd className="text-xs text-slate-500">
            {piecesPerBox > 1 ? (
              <>
                1 box = {item.unitsPerBox} pcs
                {item.boxNote && <> · {item.boxNote}</>}
              </>
            ) : (
              <>Counted in pieces</>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">Selling price</dt>
          <dd className="mt-0.5 text-2xl font-semibold tabular-nums text-slate-900">
            {formatCurrency(item.sellingPrice, currency)}
          </dd>
          <dd className="text-xs text-slate-500">{item.priceBasis === "SQFT" ? "per sq ft" : "per piece"}</dd>
        </div>
        {sqft !== null && (
          <div className="col-span-2 rounded-lg bg-indigo-50 px-3 py-2 ring-1 ring-inset ring-indigo-200 sm:col-span-1">
            <dt className="text-xs font-medium uppercase tracking-wide text-indigo-500">Available sq ft</dt>
            <dd className="mt-0.5 text-2xl font-semibold tabular-nums text-indigo-700">
              {sqft.toLocaleString("en-US", { maximumFractionDigits: 2 })} <span className="text-base">sq ft</span>
            </dd>
            <dd className="text-xs text-indigo-500">
              1 box = {Number(item.sqftPerBox).toLocaleString("en-US", { maximumFractionDigits: 4 })} sq ft
            </dd>
          </div>
        )}
      </dl>

      {namedBatches.length > 0 && (
        <details className="group mt-4 border-t border-slate-100 pt-3" open={expanded}>
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900">
            <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden="true" />
            Batches ({item.batches.length})
          </summary>
          <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
            {item.batches.map((b) => (
              <li
                key={b.batch || "none"}
                className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-1.5 text-sm"
              >
                <span className="font-mono text-slate-600">{b.batch || "No batch"}</span>
                <span className="text-right">
                  <span className="font-semibold tabular-nums text-slate-900">{b.label}</span>
                  {sqft !== null && (
                    <span className="ml-2 whitespace-nowrap rounded-md bg-indigo-50 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-indigo-700 ring-1 ring-indigo-200">
                      {piecesToSqft(Number(b.quantity), size).toLocaleString("en-US", { maximumFractionDigits: 2 })} sq ft
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

export function StockLookupClient({ currency }: { currency: "BDT" | "USD" }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [data, setData] = useState<StockLookupResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[]>([]);

  useEffect(() => {
    setRecent(readRecent());
  }, []);

  // Press "/" anywhere on the page to jump to the search box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (e.key === "/" && !typing) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // Debounced search; a newer keystroke cancels the previous request so old answers never overwrite new ones.
  useEffect(() => {
    const q = query.trim();
    if (q === "") {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/stock-lookup?q=${encodeURIComponent(q)}`, { signal: controller.signal });
        if (res.status === 401) {
          window.location.href = "/login";
          return;
        }
        if (!res.ok) throw new Error("search failed");
        setData((await res.json()) as StockLookupResponse);
        setError(null);
        setLoading(false);
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        setError("Could not check stock right now. Check your connection and try again.");
        setLoading(false);
      }
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const remember = useCallback((q: string) => {
    const value = q.trim();
    if (value.length < 2) return;
    const next = [value, ...readRecent().filter((r) => r.toLowerCase() !== value.toLowerCase())].slice(0, MAX_RECENT);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      // Private mode or full storage: recents are a convenience only.
    }
    setRecent(next);
  }, []);

  const clearRecent = () => {
    try {
      localStorage.removeItem(RECENT_KEY);
    } catch {
      // ignore
    }
    setRecent([]);
  };

  const results = data?.results ?? [];
  const hasQuery = query.trim() !== "";
  const exactSingle = results.length === 1;

  return (
    <div>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          remember(query);
        }}
      >
        <label htmlFor="stock-search" className="sr-only">
          Search products by code, SKU or name
        </label>
        <div className="relative">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input
            ref={inputRef}
            id="stock-search"
            type="search"
            inputMode="search"
            enterKeyHint="search"
            autoFocus
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Product code, SKU or name…"
            className="w-full rounded-xl border border-slate-300 bg-white py-4 pl-12 pr-24 text-lg text-slate-900 shadow-xs outline-none transition placeholder:text-slate-400 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/15 [&::-webkit-search-cancel-button]:hidden"
          />
          <div className="absolute inset-y-0 right-3 flex items-center gap-2">
            {loading && <Loader2 className="h-5 w-5 animate-spin text-slate-400" aria-label="Searching" />}
            {hasQuery && (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  inputRef.current?.focus();
                }}
                className="rounded-full p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                aria-label="Clear search"
              >
                <X className="h-5 w-5" />
              </button>
            )}
            {!hasQuery && (
              <kbd className="hidden rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-400 sm:block">
                /
              </kbd>
            )}
          </div>
        </div>
      </form>

      <div className="mt-6" aria-live="polite">
        {error && (
          <div role="alert" className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {!hasQuery && !error && (
          <div>
            {recent.length > 0 ? (
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" /> Recent searches
                  </p>
                  <button type="button" onClick={clearRecent} className="text-xs font-medium text-slate-500 hover:text-slate-800">
                    Clear
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {recent.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => {
                        setQuery(r);
                        inputRef.current?.focus();
                      }}
                      className="rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-sm font-medium text-slate-700 transition hover:border-indigo-300 hover:text-indigo-700"
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <EmptyState
                icon={<PackageSearch className="h-6 w-6" />}
                title="Search to check stock"
                description="Start typing a product code, SKU or name. Results show up as you type, with the stock level and price."
              />
            )}
          </div>
        )}

        {hasQuery && data && !error && (
          <>
            {results.length === 0 && !loading ? (
              <EmptyState
                icon={<PackageSearch className="h-6 w-6" />}
                title={`No product matches “${data.query}”`}
                description="Check the spelling or try a shorter part of the code. Archived products are not shown."
              />
            ) : (
              <>
                <p className="mb-3 text-sm text-slate-500">
                  {results.length}
                  {data.truncated ? "+" : ""} {results.length === 1 ? "result" : "results"}
                  {data.truncated && " — showing the best matches. Type more of the code to narrow it down."}
                </p>
                <ul className={cn("space-y-3 transition-opacity", loading && "opacity-60")}>
                  {results.map((item) => (
                    <ResultCard key={item.variantId} item={item} currency={currency} expanded={exactSingle} />
                  ))}
                </ul>
                <p className="mt-4 text-center text-xs text-slate-400">
                  Checked at {new Date(data.asOf).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}.
                  Counts include only approved stock.
                </p>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
