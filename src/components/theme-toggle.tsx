"use client";

import { useEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { applyTheme, readTheme, saveTheme, THEME_KEY, type Theme } from "@/lib/theme";
import { cn } from "@/lib/utils";

const OPTIONS: Array<{ value: Theme; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

/** The saved theme, kept in step with other tabs and (for "system") with the device setting. */
export function useTheme(): [Theme | null, (t: Theme) => void] {
  // null until mounted, so the server and first client render match.
  const [theme, setTheme] = useState<Theme | null>(null);

  useEffect(() => {
    setTheme(readTheme());
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onSystem = () => applyTheme(readTheme());
    const onStorage = (e: StorageEvent) => {
      if (e.key === THEME_KEY) {
        const next = readTheme();
        setTheme(next);
        applyTheme(next);
      }
    };
    media.addEventListener("change", onSystem);
    window.addEventListener("storage", onStorage);
    return () => {
      media.removeEventListener("change", onSystem);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  function choose(next: Theme) {
    setTheme(next);
    saveTheme(next);
  }
  return [theme, choose];
}

/** One-click Light <-> Dark button (the full Light / Dark / System choice is in the account menu). */
export function ThemeToggle({ className }: { className?: string }) {
  const [, choose] = useTheme();
  return (
    <button
      type="button"
      // Read the live state at click time, so this never disagrees with what is on screen.
      onClick={() => choose(document.documentElement.classList.contains("dark") ? "light" : "dark")}
      title="Toggle dark mode"
      aria-label="Toggle dark mode"
      className={cn(
        "relative inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-900",
        className
      )}
    >
      {/* Both icons are always in the markup; CSS shows the one that fits the current theme. */}
      <Sun className="hidden h-[18px] w-[18px] dark:block" />
      <Moon className="h-[18px] w-[18px] dark:hidden" />
    </button>
  );
}

/** Light / Dark / System picker used inside the account menu. */
export function ThemePicker() {
  const [theme, choose] = useTheme();
  return (
    <div role="radiogroup" aria-label="Theme" className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1">
      {OPTIONS.map(({ value, label, icon: Icon }) => {
        const active = theme === value;
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => choose(value)}
            className={cn(
              "flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition",
              active ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"
            )}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        );
      })}
    </div>
  );
}
