/**
 * Where to send the browser when a server action refused because of the session itself (not a
 * business rule): a disabled account, a revoked/expired session or no session at all. Null means
 * "show the error on the page".
 */
export function authRedirectFor(res: { ok: boolean; code?: string; error?: string }): string | null {
  if (res.ok || res.code !== "FORBIDDEN") return null;
  const msg = (res.error ?? "").toLowerCase();
  if (msg.includes("disabled")) return "/login?error=disabled";
  if (msg.includes("signed out") || msg.includes("authentication required")) return "/login?error=signed-out";
  return null;
}
