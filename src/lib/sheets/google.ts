import { createSign } from "node:crypto";

/**
 * Minimal Google Sheets client for a service account (no SDK): signs a JWT with RS256, swaps it
 * for an access token, then calls the Sheets REST API. Credentials come from the environment:
 * GOOGLE_SERVICE_ACCOUNT_EMAIL and GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY (PEM; "\n" escapes allowed).
 */

const SCOPE = "https://www.googleapis.com/auth/spreadsheets";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://sheets.googleapis.com/v4/spreadsheets";

export function sheetsCredentials(): { email: string; key: string } | null {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim();
  const key = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?.replace(/\\n/g, "\n").trim();
  if (!email || !key || !key.includes("PRIVATE KEY")) return null;
  return { email, key };
}

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

/** Signed service-account assertion (exported for tests). */
export function signJwt(email: string, privateKey: string, now = Math.floor(Date.now() / 1000)): string {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({ iss: email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${b64url(signer.sign(privateKey))}`;
}

let cached: { token: string; expires: number } | null = null;

async function accessToken(): Promise<string> {
  if (cached && cached.expires > Date.now() + 60_000) return cached.token;
  const creds = sheetsCredentials();
  if (!creds) throw new Error("Google service account credentials are not configured.");
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: signJwt(creds.email, creds.key) }),
  });
  if (!res.ok) throw new Error(`Google token request failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const json = (await res.json()) as { access_token: string; expires_in: number };
  cached = { token: json.access_token, expires: Date.now() + json.expires_in * 1000 };
  return json.access_token;
}

async function call<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`Google Sheets error (${res.status}): ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as T;
}

const range = (tab: string, cells = "A1") => encodeURIComponent(`'${tab.replace(/'/g, "''")}'!${cells}`);

export async function listTabs(spreadsheetId: string): Promise<string[]> {
  const meta = await call<{ sheets: Array<{ properties: { title: string } }> }>(`${API}/${spreadsheetId}?fields=sheets.properties.title`);
  return meta.sheets.map((s) => s.properties.title);
}

/** Creates the tab with a header row if it does not exist yet. */
export async function ensureTab(spreadsheetId: string, tab: string, header: string[], known?: string[]): Promise<void> {
  const tabs = known ?? (await listTabs(spreadsheetId));
  if (tabs.includes(tab)) return;
  await call(`${API}/${spreadsheetId}:batchUpdate`, {
    method: "POST",
    body: JSON.stringify({ requests: [{ addSheet: { properties: { title: tab, gridProperties: { frozenRowCount: 1 } } } }] }),
  });
  await call(`${API}/${spreadsheetId}/values/${range(tab)}?valueInputOption=RAW`, {
    method: "PUT",
    body: JSON.stringify({ values: [header] }),
  });
  tabs.push(tab);
}

export async function appendRows(spreadsheetId: string, tab: string, rows: Array<Array<string | number>>): Promise<void> {
  if (rows.length === 0) return;
  await call(`${API}/${spreadsheetId}/values/${range(tab)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
    method: "POST",
    body: JSON.stringify({ values: rows }),
  });
}

/** Clears everything below the header row. */
export async function clearTab(spreadsheetId: string, tab: string): Promise<void> {
  await call(`${API}/${spreadsheetId}/values/${range(tab, "A2:ZZ")}:clear`, { method: "POST", body: "{}" });
}
