"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Clock, Loader2, PackageSearch, Search, X } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { cn } from "@/lib/utils";
import { piecesToSqft, usesSqft } from "@/components/sqft-badge";
import type { StockStatus } from "@/lib/stock-lookup";
import type { PublicStockResponse, PublicStockResult } from "@/app/api/public/stock-lookup/route";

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

/** Every search word must appear in the code, SKU, name, category or details (any case). */
function filterLocal(items: PublicStockResult[], q: string): PublicStockResult[] {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    const hay = [item.productCode, item.sku, item.productName, item.categoryName, item.attributes ?? ""].join(" ").toLowerCase();
    return terms.every((t) => hay.includes(t));
  });
}

const ACCENT: Record<StockStatus, string> = {
  IN_STOCK: "before:bg-emerald-500",
  LOW: "before:bg-amber-500",
  OUT: "before:bg-red-400",
};

function ResultCard({ item }: { item: PublicStockResult }) {
  const status = STATUS_STYLE[item.status];
  const piecesPerBox = Number(item.unitsPerBox);
  const size = { unitsPerBox: piecesPerBox, sqftPerBox: Number(item.sqftPerBox) };
  const sqft = usesSqft(size) ? piecesToSqft(Number(item.available), size) : null;
  const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  // "SPC Lock Flooring 5mm" + "5mm" would say the same thing twice.
  const detail = item.attributes && !item.productName.toLowerCase().includes(item.attributes.toLowerCase()) ? item.attributes : null;
  const out = item.status === "OUT";

  return (
    <li
      className={cn(
        "relative flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white p-4 pl-5 shadow-2xs transition hover:border-slate-300 hover:shadow-sm",
        "before:absolute before:inset-y-0 before:left-0 before:w-1",
        ACCENT[item.status]
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate font-mono text-base font-bold tracking-tight text-slate-900">{item.productCode}</h3>
          <p className="truncate text-sm text-slate-600">
            {item.productName}
            {detail && <span className="text-slate-400"> · {detail}</span>}
          </p>
        </div>
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset",
            status.badge
          )}
        >
          <span className={cn("h-1.5 w-1.5 rounded-full", status.dot)} aria-hidden="true" />
          {status.label}
        </span>
      </div>

      <div className="mt-4 flex items-end justify-between gap-3">
        <div className={cn(out && "text-slate-400")}>
          <p className="text-3xl font-semibold leading-none tabular-nums text-slate-900">
            {sqft !== null ? fmt(sqft) : item.availableLabel}
            {sqft !== null && <span className="ml-1 text-sm font-medium text-slate-500">sq ft</span>}
          </p>
          {sqft !== null && <p className="mt-1.5 text-sm tabular-nums text-slate-500">{item.availableLabel}</p>}
        </div>
        {item.categoryName && !item.productName.toLowerCase().includes(item.categoryName.toLowerCase()) && (
          <span className="mb-0.5 truncate rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-500">{item.categoryName}</span>
        )}
      </div>

      <p className="mt-3 border-t border-slate-100 pt-2.5 text-xs text-slate-500">
        {piecesPerBox > 1 ? (
          <>
            1 box = {item.unitsPerBox} pcs
            {sqft !== null && <> = {Number(item.sqftPerBox).toLocaleString("en-US", { maximumFractionDigits: 4 })} sq ft</>}
            {item.boxNote && <> · {item.boxNote}</>}
          </>
        ) : (
          <>Counted in pieces</>
        )}
      </p>
    </li>
  );
}

/**
 * The public home page: every product with how much is in stock, and a search box to narrow it.
 * Shows no prices. When the whole catalog fits in `initial`, search filters it in the browser;
 * otherwise each search asks the server.
 */
export function PublicStockLookup({ initial }: { initial: PublicStockResponse }) {
  const searchLocally = !initial.truncated;
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [data, setData] = useState<PublicStockResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<StockStatus | "ALL">("ALL");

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
    if (q === "" || searchLocally) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/public/stock-lookup?q=${encodeURIComponent(q)}`, { signal: controller.signal });
        if (!res.ok) throw new Error("search failed");
        setData((await res.json()) as PublicStockResponse);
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
  }, [query, searchLocally]);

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

  const hasQuery = query.trim() !== "";
  const shown: PublicStockResponse | null = useMemo(() => {
    if (!hasQuery) return initial;
    if (searchLocally) return { ...initial, query: query.trim(), results: filterLocal(initial.results, query.trim()) };
    return data;
  }, [hasQuery, searchLocally, initial, query, data]);
  const matched = useMemo(() => shown?.results ?? [], [shown]);
  const counts = useMemo(() => {
    const c: Record<StockStatus | "ALL", number> = { ALL: matched.length, IN_STOCK: 0, LOW: 0, OUT: 0 };
    for (const r of matched) c[r.status] += 1;
    return c;
  }, [matched]);
  const results = statusFilter === "ALL" ? matched : matched.filter((r) => r.status === statusFilter);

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

        {!hasQuery && !error && recent.length > 0 && (
          <div className="mb-5">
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
        )}

        {shown && !error && (
          <>
            {results.length === 0 && !loading ? (
              matched.length > 0 ? (
                <EmptyState
                  icon={<PackageSearch className="h-6 w-6" />}
                  title="Nothing in this stock level"
                  description="Choose another filter above to see the rest."
                />
              ) : hasQuery ? (
                <EmptyState
                  icon={<PackageSearch className="h-6 w-6" />}
                  title={`No product matches “${shown.query}”`}
                  description="Check the spelling or try a shorter part of the code. Archived products are not shown."
                />
              ) : (
                <EmptyState
                  icon={<PackageSearch className="h-6 w-6" />}
                  title="No products yet"
                  description="Products will show up here once they are added to the catalog."
                />
              )
            ) : (
              <>
                {counts.ALL > 0 && (
                  <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Filter by stock level">
                    {(
                      [
                        ["ALL", "All", ""],
                        ["IN_STOCK", "In stock", STATUS_STYLE.IN_STOCK.dot],
                        ["LOW", "Low stock", STATUS_STYLE.LOW.dot],
                        ["OUT", "Out of stock", STATUS_STYLE.OUT.dot],
                      ] as const
                    )
                      .filter(([key]) => key === "ALL" || counts[key] > 0)
                      .map(([key, label, dot]) => (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={statusFilter === key}
                          onClick={() => setStatusFilter(key)}
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-medium transition",
                            statusFilter === key
                              ? "border-slate-900 bg-slate-900 text-white"
                              : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                          )}
                        >
                          {dot && <span className={cn("h-2 w-2 rounded-full", dot)} aria-hidden="true" />}
                          {label}
                          <span className={cn("tabular-nums", statusFilter === key ? "text-white/70" : "text-slate-400")}>{counts[key]}</span>
                        </button>
                      ))}
                  </div>
                )}
                <p className="mb-3 text-sm text-slate-500">
                  {hasQuery ? (
                    <>
                      {results.length}
                      {shown.truncated ? "+" : ""} {results.length === 1 ? "match" : "matches"}
                      {shown.truncated && " — showing the best matches. Type more of the code to narrow it down."}
                    </>
                  ) : (
                    <>
                      {shown.truncated ? `First ${results.length}` : results.length} {results.length === 1 ? "product" : "products"}
                      {shown.truncated && " — search to find the rest."}
                    </>
                  )}
                </p>
                <ul className={cn("grid gap-3 sm:grid-cols-2 lg:grid-cols-3", loading && "opacity-60 transition-opacity")}>
                  {results.map((item) => (
                    <ResultCard key={item.variantId} item={item} />
                  ))}
                </ul>
                <p className="mt-4 text-center text-xs text-slate-400">
                  Checked at {new Date(shown.asOf).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Dhaka" })}.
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
