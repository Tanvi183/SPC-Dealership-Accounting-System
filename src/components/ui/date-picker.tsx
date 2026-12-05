"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Date picker used by every date field: a styled calendar instead of the browser's own pop-up.
 * Values are plain "YYYY-MM-DD" keys (what the server expects). Works controlled (value/onChange)
 * or uncontrolled inside a normal <form> (name/defaultValue), so it also serves the GET filters.
 */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const POPUP_W = 300;
const POPUP_H = 372;

const pad = (n: number) => String(n).padStart(2, "0");
const toKey = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const isKey = (v: string | undefined | null): v is string => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v));
const parse = (key: string) => {
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  return { y, m: m - 1, d };
};
/** Calendar arithmetic on keys, free of time zones. */
const shiftDays = (key: string, delta: number) => {
  const { y, m, d } = parse(key);
  const t = new Date(Date.UTC(y, m, d + delta));
  return toKey(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate());
};
const shiftMonths = (key: string, delta: number) => {
  const { y, m, d } = parse(key);
  const first = new Date(Date.UTC(y, m + delta, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return toKey(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last));
};
const localToday = () => {
  const n = new Date();
  return toKey(n.getFullYear(), n.getMonth(), n.getDate());
};
const label = (key: string) =>
  new Date(`${key}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export interface DatePickerProps {
  /** Controlled value ("YYYY-MM-DD" or ""). */
  value?: string;
  /** Uncontrolled starting value. */
  defaultValue?: string;
  onChange?: (value: string) => void;
  /** Field name, for plain <form> submits (filters). */
  name?: string;
  required?: boolean;
  placeholder?: string;
  /** Earliest / latest day that can be chosen. */
  min?: string;
  max?: string;
  /** Today in the business time zone; defaults to the device's date. */
  today?: string;
  /** Classes for the box (pass the same classes the old <input> had). */
  className?: string;
  id?: string;
  disabled?: boolean;
}

export function DatePicker({ value, defaultValue = "", onChange, name, required, placeholder = "Select date", min, max, today: todayProp, className, id, disabled }: DatePickerProps) {
  const controlled = value !== undefined;
  const [inner, setInner] = useState(defaultValue);
  const current = controlled ? value : inner;
  const selected = isKey(current) ? current : "";
  const today = isKey(todayProp) ? todayProp : localToday();

  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"days" | "months">("days");
  const [cursor, setCursor] = useState(selected || today);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);

  const commit = useCallback(
    (key: string) => {
      if (!controlled) setInner(key);
      onChange?.(key);
    },
    [controlled, onChange]
  );
  const blocked = useCallback((key: string) => Boolean((isKey(min) && key < min) || (isKey(max) && key > max)), [min, max]);

  const place = useCallback(() => {
    const r = trigger.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom;
    const top = below >= POPUP_H + 12 || r.top < POPUP_H + 12 ? r.bottom + 6 : r.top - POPUP_H - 6;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - POPUP_W - 8));
    setPos({ left, top: Math.max(8, top) });
  }, []);

  function show() {
    if (disabled) return;
    setCursor(selected || (blocked(today) ? (isKey(min) ? min : (max as string)) : today));
    setView("days");
    place();
    setOpen(true);
  }

  // Keep it attached to the box while the page scrolls or resizes; close on outside click / Esc.
  useLayoutEffect(() => {
    if (!open) return;
    popup.current?.focus({ preventScroll: true });
    const onMove = () => place();
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!popup.current?.contains(t) && !trigger.current?.contains(t)) setOpen(false);
    };
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    document.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
      document.removeEventListener("mousedown", onDown);
    };
  }, [open, place]);

  function pick(key: string) {
    if (blocked(key)) return;
    commit(key);
    setOpen(false);
    trigger.current?.focus();
  }

  function onKeyDown(e: React.KeyboardEvent) {
    const move = (next: string) => {
      e.preventDefault();
      setCursor(next);
    };
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    } else if (view !== "days") return;
    else if (e.key === "ArrowLeft") move(shiftDays(cursor, -1));
    else if (e.key === "ArrowRight") move(shiftDays(cursor, 1));
    else if (e.key === "ArrowUp") move(shiftDays(cursor, -7));
    else if (e.key === "ArrowDown") move(shiftDays(cursor, 7));
    else if (e.key === "PageUp") move(shiftMonths(cursor, e.shiftKey ? -12 : -1));
    else if (e.key === "PageDown") move(shiftMonths(cursor, e.shiftKey ? 12 : 1));
    else if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      pick(cursor);
    }
  }

  const { y, m } = parse(cursor);
  const firstWeekday = new Date(Date.UTC(y, m, 1)).getUTCDay();
  const cells = Array.from({ length: 42 }, (_, i) => shiftDays(toKey(y, m, 1), i - firstWeekday));
  const yesterday = shiftDays(today, -1);

  const nav = "inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-900";

  return (
    <div className="relative">
      <button
        ref={trigger}
        id={id}
        type="button"
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={cn(
          "flex items-center justify-between gap-2 text-left outline-none disabled:cursor-not-allowed disabled:opacity-60",
          !/(^|s)w-/.test(className ?? "") && "w-full",
          className,
          open && "border-indigo-500 ring-2 ring-indigo-500/15"
        )}
      >
        <span className={cn("truncate tabular-nums", !selected && "text-slate-400")}>{selected ? label(selected) : placeholder}</span>
        <CalendarDays className="h-4 w-4 shrink-0 text-slate-400" />
      </button>
      {/* Carries the value for <form> submits, and the "required" check when empty. */}
      <input
        name={name}
        value={selected}
        required={required}
        readOnly
        tabIndex={-1}
        aria-hidden
        onFocus={() => trigger.current?.focus()}
        className="pointer-events-none absolute inset-x-0 bottom-0 h-px w-full opacity-0"
      />

      {open &&
        pos &&
        createPortal(
          <div
            ref={popup}
            role="dialog"
            aria-label="Choose a date"
            tabIndex={-1}
            onKeyDown={onKeyDown}
            style={{ left: pos.left, top: pos.top, width: POPUP_W }}
            className="fixed z-[70] rounded-2xl border border-slate-200 bg-white p-3 text-sm text-slate-900 shadow-xl outline-none"
          >
            {/* Header */}
            <div className="mb-2 flex items-center justify-between gap-1">
              <button
                type="button"
                onClick={() => (view === "days" ? setCursor(shiftMonths(cursor, -1)) : setCursor(shiftMonths(cursor, -12)))}
                className={nav}
                aria-label={view === "days" ? "Previous month" : "Previous year"}
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setView(view === "days" ? "months" : "days")}
                className="rounded-lg px-3 py-1.5 text-sm font-semibold text-slate-900 hover:bg-slate-100"
                aria-label="Choose month and year"
              >
                {view === "days" ? `${MONTHS[m]} ${y}` : y}
              </button>
              <button
                type="button"
                onClick={() => (view === "days" ? setCursor(shiftMonths(cursor, 1)) : setCursor(shiftMonths(cursor, 12)))}
                className={nav}
                aria-label={view === "days" ? "Next month" : "Next year"}
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            {view === "months" ? (
              <div className="grid grid-cols-3 gap-1.5 py-1">
                {MONTHS.map((name, i) => {
                  const on = i === m;
                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={() => {
                        setCursor(toKey(y, i, Math.min(parse(cursor).d, new Date(Date.UTC(y, i + 1, 0)).getUTCDate())));
                        setView("days");
                      }}
                      className={cn("rounded-lg py-2.5 text-sm font-medium", on ? "bg-indigo-600 text-white" : "text-slate-700 hover:bg-slate-100")}
                    >
                      {name.slice(0, 3)}
                    </button>
                  );
                })}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-7 pb-1 text-center text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  {WEEKDAYS.map((w) => (
                    <span key={w} className="py-1">
                      {w}
                    </span>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-y-0.5" role="grid">
                  {cells.map((key) => {
                    const p = parse(key);
                    const inMonth = p.m === m;
                    const isSel = key === selected;
                    const isToday = key === today;
                    const isCursor = key === cursor;
                    const off = blocked(key);
                    return (
                      <button
                        key={key}
                        type="button"
                        tabIndex={-1}
                        disabled={off}
                        onClick={() => pick(key)}
                        onMouseEnter={() => setCursor(key)}
                        aria-label={label(key)}
                        aria-pressed={isSel}
                        className={cn(
                          "mx-auto flex h-9 w-9 items-center justify-center rounded-full text-sm tabular-nums transition",
                          isSel
                            ? "bg-indigo-600 font-semibold text-white"
                            : isToday
                              ? "font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-300 hover:bg-indigo-50"
                              : inMonth
                                ? "text-slate-800 hover:bg-slate-100"
                                : "text-slate-300 hover:bg-slate-50",
                          isCursor && !isSel && "bg-slate-100",
                          off && "cursor-not-allowed opacity-30 hover:bg-transparent"
                        )}
                      >
                        {p.d}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {/* Footer */}
            <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2">
              <div className="flex gap-1">
                <button type="button" disabled={blocked(today)} onClick={() => pick(today)} className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-40">
                  Today
                </button>
                <button type="button" disabled={blocked(yesterday)} onClick={() => pick(yesterday)} className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-40">
                  Yesterday
                </button>
              </div>
              {!required && selected && (
                <button
                  type="button"
                  onClick={() => {
                    commit("");
                    setOpen(false);
                    trigger.current?.focus();
                  }}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                >
                  <X className="h-3.5 w-3.5" /> Clear
                </button>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
