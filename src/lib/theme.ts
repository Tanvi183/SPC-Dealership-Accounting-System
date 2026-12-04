/**
 * Light / dark theme. The choice ("light", "dark" or "system") is kept in this browser's
 * localStorage; "system" follows the device setting. The class "dark" on <html> switches the
 * palette (see src/app/globals.css).
 */
export type Theme = "light" | "dark" | "system";

export const THEME_KEY = "spc-theme";
export const THEMES: Theme[] = ["light", "dark", "system"];

export function isTheme(v: unknown): v is Theme {
  return v === "light" || v === "dark" || v === "system";
}

export function readTheme(): Theme {
  try {
    const v = window.localStorage.getItem(THEME_KEY);
    return isTheme(v) ? v : "system";
  } catch {
    return "system";
  }
}

export function resolveDark(theme: Theme): boolean {
  return theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
}

export function applyTheme(theme: Theme): void {
  document.documentElement.classList.toggle("dark", resolveDark(theme));
}

export function saveTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Storage can be blocked (private mode); the theme still applies for this visit.
  }
  applyTheme(theme);
}

/**
 * Runs in <head> before the first paint, so a dark-theme user never sees a white flash.
 * Kept as a plain string because it executes before React loads.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem(${JSON.stringify(THEME_KEY)});var d=t==='dark'||((t!=='light')&&window.matchMedia('(prefers-color-scheme: dark)').matches);if(d)document.documentElement.classList.add('dark')}catch(e){}})();`;
