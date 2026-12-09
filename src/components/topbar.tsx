"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import type { Role } from "@prisma/client";
import { Bell, CalendarDays, ChevronDown, CornerDownLeft, Eye, KeyRound, LogOut, Menu, Plus, Search, ShieldCheck } from "lucide-react";
import { ICON_MAP } from "@/components/nav-icons";
import { ThemePicker, ThemeToggle } from "@/components/theme-toggle";
import { cn } from "@/lib/utils";

export interface TopbarNavItem {
  href: string;
  label: string;
  icon: string;
}
export interface TopbarNavGroup {
  label: string | null;
  items: TopbarNavItem[];
}

const ROLE_LABEL: Record<Role, string> = { ADMIN: "Admin", MANAGER: "Manager", SHAREHOLDER: "Shareholder" };
const ROLE_BADGE: Record<Role, string> = {
  ADMIN: "bg-slate-900 text-white",
  MANAGER: "bg-emerald-100 text-emerald-800",
  SHAREHOLDER: "bg-sky-100 text-sky-800",
};

/** "New …" shortcuts for people who can enter data (Admin and Manager). */
const QUICK_CREATE: Array<{ href: string; label: string; hint: string }> = [
  { href: "/sales/new", label: "New sale", hint: "Invoice a customer" },
  { href: "/stock-in/new", label: "Stock in", hint: "Receive goods from a supplier" },
  { href: "/payments/new", label: "Payment", hint: "Receive from a customer or pay a supplier" },
  { href: "/expenses?new=1", label: "Expense", hint: "Rent, transport, salaries…" },
  { href: "/returns/new", label: "Sale return", hint: "Goods coming back" },
  { href: "/stock-adjustments/new", label: "Stock adjustment", hint: "Fix a count, damage or loss" },
];

const SUB_LABEL: Record<string, string> = { new: "New", invoice: "Invoice", transactions: "Transactions" };

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "?";
  const last = parts.length > 1 ? parts[parts.length - 1]![0] : "";
  return (first + last).toUpperCase();
}

/** Closes on outside click and Escape. */
function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return { open, setOpen, ref };
}

const iconBtn =
  "relative inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-900";
const panel = "absolute right-0 top-[calc(100%+8px)] z-40 rounded-xl border border-slate-200 bg-white shadow-xl shadow-slate-900/10";

export function Topbar({
  user,
  groups,
  pendingCount,
  businessName,
  canCreate,
  todayLabel,
  onOpenNav,
}: {
  user: { name: string; email: string; role: Role };
  groups: TopbarNavGroup[];
  pendingCount: number;
  businessName: string;
  canCreate: boolean;
  todayLabel: string;
  onOpenNav: () => void;
}) {
  const pathname = usePathname();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [isMac, setIsMac] = useState(false);

  useEffect(() => {
    setIsMac(/mac|iphone|ipad/i.test(navigator.platform));
    const onKey = (e: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName ?? "") || (e.target as HTMLElement)?.isContentEditable;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Where am I? "Catalog & stock / Products / New", from the longest matching menu entry.
  const crumb = useMemo(() => {
    let best: { item: TopbarNavItem; group: string | null } | null = null;
    for (const g of groups)
      for (const item of g.items)
        if ((pathname === item.href || pathname.startsWith(`${item.href}/`)) && (!best || item.href.length > best.item.href.length))
          best = { item, group: g.label };
    if (!best) return null;
    const rest = pathname.slice(best.item.href.length).split("/").filter(Boolean);
    const sub = rest.length ? SUB_LABEL[rest[rest.length - 1]!] ?? "Details" : null;
    return { group: best.group, page: best.item.label, sub, href: best.item.href };
  }, [groups, pathname]);

  const pendingLabel =
    user.role === "ADMIN"
      ? `${pendingCount} waiting for your approval`
      : `${pendingCount} of your entries waiting for the Admin`;

  return (
    <>
      <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur-md print:hidden lg:px-8">
        {/* Left: menu button (mobile) and where you are */}
        <div className="flex min-w-0 items-center gap-2">
          <button type="button" onClick={onOpenNav} className={cn(iconBtn, "-ml-2 lg:hidden")} aria-label="Open navigation">
            <Menu className="h-5 w-5" />
          </button>
          <nav aria-label="Breadcrumb" className="min-w-0">
            {crumb ? (
              <ol className="flex min-w-0 items-center gap-1.5 text-sm">
                {crumb.group && (
                  <li className="hidden truncate text-slate-400 md:block">
                    {crumb.group}
                    <span className="ml-1.5 text-slate-300">/</span>
                  </li>
                )}
                <li className="min-w-0 truncate">
                  {crumb.sub ? (
                    <Link href={crumb.href} className="text-slate-500 hover:text-slate-900">
                      {crumb.page}
                    </Link>
                  ) : (
                    <span className="font-semibold text-slate-900">{crumb.page}</span>
                  )}
                </li>
                {crumb.sub && (
                  <li className="flex items-center gap-1.5 font-semibold text-slate-900">
                    <span className="text-slate-300">/</span>
                    {crumb.sub}
                  </li>
                )}
              </ol>
            ) : (
              <span className="truncate text-sm font-semibold text-slate-900">{businessName}</span>
            )}
          </nav>
        </div>

        {/* Middle: search / jump to */}
        <div className="mx-auto hidden w-full max-w-sm flex-1 md:block">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="flex h-9 w-full items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-400 transition hover:border-slate-300 hover:bg-white"
            aria-label="Search pages and actions"
          >
            <Search className="h-4 w-4 shrink-0" />
            <span className="flex-1 truncate text-left">Search pages and actions…</span>
            <kbd className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-sans text-[11px] font-medium text-slate-500">
              {isMac ? "⌘ K" : "Ctrl K"}
            </kbd>
          </button>
        </div>

        {/* Right: date, status, create, alerts, theme, account */}
        <div className="ml-auto flex items-center gap-1 md:ml-0">
          <button type="button" onClick={() => setPaletteOpen(true)} className={cn(iconBtn, "md:hidden")} aria-label="Search pages and actions">
            <Search className="h-[18px] w-[18px]" />
          </button>

          <span className="mr-2 hidden items-center gap-1.5 text-xs font-medium text-slate-500 2xl:inline-flex" title="Business date">
            <CalendarDays className="h-3.5 w-3.5 text-slate-400" />
            {todayLabel}
          </span>

          {user.role === "SHAREHOLDER" && (
            <span className="mr-1 hidden items-center gap-1.5 rounded-full bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700 ring-1 ring-inset ring-sky-100 xl:inline-flex">
              <Eye className="h-3.5 w-3.5" />
              Read-only
            </span>
          )}
          {user.role === "MANAGER" && (
            <span className="mr-1 hidden items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-100 xl:inline-flex">
              <ShieldCheck className="h-3.5 w-3.5" />
              Entries need approval
            </span>
          )}

          {canCreate && <QuickCreate />}

          {user.role !== "SHAREHOLDER" && (
            <Link href="/approvals" className={iconBtn} aria-label={pendingCount > 0 ? pendingLabel : "Approvals"} title={pendingCount > 0 ? pendingLabel : "No approvals waiting"}>
              <Bell className="h-[18px] w-[18px]" />
              {pendingCount > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-[color:var(--surface)]">
                  {pendingCount > 99 ? "99+" : pendingCount}
                </span>
              )}
            </Link>
          )}

          <ThemeToggle />
          <AccountMenu user={user} />
        </div>
      </header>

      {paletteOpen && (
        <CommandPalette groups={groups} canCreate={canCreate} onClose={() => setPaletteOpen(false)} />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// "+ New" menu
// ---------------------------------------------------------------------------------------------

function QuickCreate() {
  const { open, setOpen, ref } = usePopover();
  return (
    <div className="relative mr-1" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
      >
        <Plus className="h-4 w-4" />
        <span className="hidden sm:inline">New</span>
        <ChevronDown className={cn("hidden h-3.5 w-3.5 opacity-70 transition sm:block", open && "rotate-180")} />
      </button>
      {open && (
        <div role="menu" className={cn(panel, "w-64 p-1.5")}>
          <p className="px-2.5 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Create</p>
          {QUICK_CREATE.map((a) => (
            <Link key={a.href} href={a.href} role="menuitem" onClick={() => setOpen(false)} className="block rounded-lg px-2.5 py-2 transition hover:bg-slate-100">
              <span className="block text-sm font-medium text-slate-900">{a.label}</span>
              <span className="block text-xs text-slate-500">{a.hint}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Account menu
// ---------------------------------------------------------------------------------------------

function AccountMenu({ user }: { user: { name: string; email: string; role: Role } }) {
  const { open, setOpen, ref } = usePopover();
  return (
    <div className="relative ml-1" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Account menu"
        className="flex h-9 items-center gap-2 rounded-full py-0.5 pl-0.5 pr-1.5 transition hover:bg-slate-100"
      >
        <span aria-hidden="true" className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-600 text-xs font-semibold text-white">
          {initialsOf(user.name)}
        </span>
        <ChevronDown className={cn("hidden h-3.5 w-3.5 text-slate-400 transition sm:block", open && "rotate-180")} />
      </button>
      {open && (
        <div role="menu" className={cn(panel, "w-72 p-2")}>
          <div className="flex items-center gap-3 px-2 pb-3 pt-2">
            <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-sm font-semibold text-white">
              {initialsOf(user.name)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-slate-900">{user.name}</p>
              <p className="truncate text-xs text-slate-500">{user.email}</p>
            </div>
            <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold", ROLE_BADGE[user.role])}>{ROLE_LABEL[user.role]}</span>
          </div>
          <div className="border-t border-slate-100 px-1 pb-2 pt-3">
            <p className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Appearance</p>
            <ThemePicker />
          </div>
          <div className="border-t border-slate-100 pt-1.5">
            <Link href="/change-password" role="menuitem" onClick={() => setOpen(false)} className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-slate-700 transition hover:bg-slate-100">
              <KeyRound className="h-4 w-4 text-slate-400" /> Change password
            </Link>
            <button
              type="button"
              role="menuitem"
              onClick={() => signOut({ callbackUrl: "/login" })}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-slate-700 transition hover:bg-red-50 hover:text-red-700"
            >
              <LogOut className="h-4 w-4 text-slate-400" /> Sign out
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Search / jump to (Ctrl+K or "/")
// ---------------------------------------------------------------------------------------------

interface PaletteEntry {
  href: string;
  label: string;
  hint: string;
  section: "Create" | "Go to";
  icon: string | null;
}

function CommandPalette({ groups, canCreate, onClose }: { groups: TopbarNavGroup[]; canCreate: boolean; onClose: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  const entries = useMemo<PaletteEntry[]>(() => {
    const out: PaletteEntry[] = [];
    if (canCreate) for (const a of QUICK_CREATE) out.push({ href: a.href, label: a.label, hint: a.hint, section: "Create", icon: null });
    for (const g of groups) for (const i of g.items) out.push({ href: i.href, label: i.label, hint: g.label ?? "", section: "Go to", icon: i.icon });
    return out;
  }, [groups, canCreate]);

  const results = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return entries;
    return entries.filter((e) => {
      const hay = `${e.label} ${e.hint} ${e.section === "Create" ? `new create add ${e.label}` : ""}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [entries, query]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const go = (e: PaletteEntry | undefined) => {
    if (!e) return;
    onClose();
    router.push(e.href);
  };

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") onClose();
    else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(results[active]);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center bg-slate-950/50 p-4 pt-[12vh] backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Search pages and actions"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl" onKeyDown={onKeyDown}>
        <div className="flex items-center gap-2.5 border-b border-slate-100 px-4">
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Go to a page or start something new…"
            className="h-12 flex-1 border-0 bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400"
            aria-label="Search"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
          />
          <kbd className="rounded border border-slate-200 px-1.5 py-0.5 font-sans text-[11px] text-slate-400">Esc</kbd>
        </div>
        <ul id="palette-list" ref={listRef} role="listbox" className="scroll-subtle max-h-[50vh] overflow-y-auto p-1.5">
          {results.length === 0 && <li className="px-3 py-8 text-center text-sm text-slate-500">Nothing matches “{query}”.</li>}
          {results.map((e, i) => {
            const Icon = e.icon ? ICON_MAP[e.icon] : Plus;
            const showHeading = i === 0 || results[i - 1]!.section !== e.section;
            return (
              <li key={`${e.section}-${e.href}`} role="presentation">
                {showHeading && <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{e.section}</p>}
                <button
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  data-index={i}
                  onClick={() => go(e)}
                  onMouseMove={() => setActive(i)}
                  className={cn("flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left", i === active ? "bg-indigo-50 text-indigo-700" : "text-slate-700")}
                >
                  {Icon && <Icon className={cn("h-4 w-4 shrink-0", i === active ? "text-indigo-600" : "text-slate-400")} />}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{e.label}</span>
                  </span>
                  {e.hint && <span className="hidden shrink-0 truncate text-xs text-slate-400 sm:block">{e.hint}</span>}
                  {i === active && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-indigo-400" />}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="flex items-center gap-4 border-t border-slate-100 bg-slate-50 px-4 py-2 text-[11px] text-slate-400">
          <span>↑↓ to move</span>
          <span>Enter to open</span>
          <span className="ml-auto">Tip: press / anywhere to search</span>
        </div>
      </div>
    </div>
  );
}
