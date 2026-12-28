// VEO own Agent API helpers (t2hub-style surface, VEO-owned data).
//
// Security model:
// - Plain API keys are shown once at generation; only a SHA-256 hash
//   and a short prefix are stored. Lookup is by hash, never by
//   comparing plain keys row by row.
// - Every REST call is scoped to the key owner's VEO account (or one
//   of that agent's own sub-agents via X-Sub-Agent). Booking/search
//   work delegates to the same action handlers the dashboard uses, so
//   balance/price gates, centre-exact verification, strict paid/credit
//   proof and backend hiding stay single-source.
// - Responses carry only sanitized fields: opaque selection refs,
//   centre/time/seats, booking state. Qiwa tokens, passwords, OTPs,
//   raw session ids and upstream payloads never cross this boundary.

export const AGENT_API_BASE = "/api/takamol/agent/v1";
export const AGENT_API_DOCS_PATH = "/api/takamol/agent/docs";
export const AGENT_API_KEY_PREFIX = "veo_";
export const AGENT_API_DEFAULT_SEARCHES = 60;
export const T2HUB_DEFAULT_BASE = "https://t2hub.app/api/takamol/agent/v1";

export type AgentApiScope = "read" | "write" | "booking";
export const AGENT_API_SCOPES: AgentApiScope[] = ["read", "write", "booking"];

export function normalizeAgentApiScopes(input: unknown): AgentApiScope[] {
  const raw = Array.isArray(input)
    ? input.map((v) => String(v))
    : typeof input === "string"
      ? input.split(",")
      : [];
  const scopes = AGENT_API_SCOPES.filter((s) =>
    raw.some((r) => r.trim().toLowerCase() === s),
  );
  return scopes.length ? scopes : [...AGENT_API_SCOPES];
}

export function agentApiScopeFor(method: string, path: string): AgentApiScope {
  if (method === "GET") return "read";
  if (/^\/(bookings|searches)(\/|$)/.test(path)) return "booking";
  return "write";
}

function randomBase64Url(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Buffer.from(buf).toString("base64url");
}

export function generateAgentApiKey(): { key: string; prefix: string } {
  const key = `${AGENT_API_KEY_PREFIX}${randomBase64Url(32)}`;
  return { key, prefix: key.slice(0, 12) };
}

export async function hashAgentApiKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(key.trim()),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export function isAgentApiKeyShape(value: string): boolean {
  return /^veo_[A-Za-z0-9_-]{32,}$/.test(value.trim());
}

export function newAgentApiId(kind: "search" | "order"): string {
  return `veo_${kind}_${randomBase64Url(18)}`;
}

// Keys/hints shown in admin UI: prefix only, never the secret part.
export function agentApiKeyHint(prefix: string): string {
  return `${prefix}••••••••`;
}

export function externalKeyHint(key: string): string {
  const t = key.trim();
  if (!t) return "";
  return t.length <= 8 ? "••••" : `${t.slice(0, 4)}••••${t.slice(-4)}`;
}

// Upstream base URL must be https and carry no credentials/query, so a
// pasted key can never ride inside the URL into logs or redirects.
export function normalizeExternalApiBase(
  input: string,
  fallback = T2HUB_DEFAULT_BASE,
): string {
  const raw = (input || fallback).trim().replace(/\/+$/, "");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("API base URL is not valid.");
  }
  if (url.protocol !== "https:") {
    throw new Error("API base URL must start with https://");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("API base URL must not contain a key, query or fragment.");
  }
  // Admins often paste the t2hub site/docs/dashboard URL instead of
  // the API base. Map only known t2hub paths to the documented base;
  // any other custom HTTPS base is left exactly as configured.
  if (url.hostname === "t2hub.app") {
    const path = url.pathname.replace(/\/+$/, "");
    if (
      path === "" ||
      path === "/api/takamol/agent/docs" ||
      path === "/takamol/agent/dashboard" ||
      path === "/takamol/agent/login"
    ) {
      return T2HUB_DEFAULT_BASE;
    }
    if (path === "/api/takamol/agent") return `${url.origin}${path}/v1`;
  }
  return url.toString().replace(/\/+$/, "");
}

export interface ExternalApiRequest {
  url: string;
  init: { method: string; headers: Record<string, string>; body?: string };
}

// Build one upstream (t2hub) call. The key goes only in the
// Authorization header of this server-side request — never in the
// URL, body, logs or any response.
export function buildExternalApiRequest(args: {
  baseUrl: string;
  apiKey: string;
  method: string;
  path: string;
  body?: unknown;
  subAgent?: string | number | null;
  idempotencyKey?: string;
}): ExternalApiRequest {
  const base = normalizeExternalApiBase(args.baseUrl);
  const path = args.path.startsWith("/") ? args.path : `/${args.path}`;
  if (path.includes("..") || /[\s\\]/.test(path)) {
    throw new Error("API path is not valid.");
  }
  const headers: Record<string, string> = {
    Accept: "application/json",
    Authorization: `Bearer ${args.apiKey.trim()}`,
  };
  if (args.subAgent !== null && args.subAgent !== undefined && String(args.subAgent).trim()) {
    headers["X-Sub-Agent"] = String(args.subAgent).trim();
  }
  if (args.idempotencyKey?.trim()) {
    headers["Idempotency-Key"] = args.idempotencyKey.trim();
  }
  const method = args.method.toUpperCase();
  const init: ExternalApiRequest["init"] = { method, headers };
  if (method !== "GET" && args.body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(args.body ?? {});
  }
  return { url: `${base}${path}`, init };
}

const SENSITIVE_KEY =
  /^(token|password|otp|secret|api_?key|authorization|checkout_?id|session_?id|session_?token|prepare_?token|exam_?session|source|diagnostics?)$/i;

// Deep-strip sensitive keys from anything about to leave via the API.
// Checkout ids are allowed only where the caller explicitly returns
// the payment-init result (handled by the route, not this stripper).
export function sanitizeAgentApiValue<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((v) => sanitizeAgentApiValue(v)) as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY.test(k)) continue;
      out[k] = sanitizeAgentApiValue(v);
    }
    return out as T;
  }
  return value;
}

export interface AgentApiEndpointDoc {
  method: string;
  path: string;
  scope: AgentApiScope;
  description: string;
}

export const AGENT_API_ENDPOINTS: AgentApiEndpointDoc[] = [
  { method: "GET", path: "/account", scope: "read", description: "Balance (BDT), price list and searches {left,quota}." },
  { method: "GET", path: "/transactions", scope: "read", description: "Transaction report. Optional ?type=bill|payment|loan|adjustment." },
  { method: "GET", path: "/choice-works", scope: "read", description: "Choice Works with claim state." },
  { method: "GET", path: "/bill-report", scope: "read", description: "Bill rows and billed/paid totals." },
  { method: "GET", path: "/sub-agent-monitoring", scope: "read", description: "Sub-agent balances." },
  { method: "POST", path: "/sub-agents", scope: "write", description: "Add a sub-agent (parent agent key only). Body: name, phone_number, password, rate." },
  { method: "GET", path: "/sub-agents", scope: "read", description: "List own sub-agents." },
  { method: "GET", path: "/sub-agents/{id}", scope: "read", description: "One own sub-agent." },
  { method: "POST", path: "/sub-agents/{id}", scope: "write", description: "Change name/status/rate of own sub-agent." },
  { method: "POST", path: "/sub-agents/{id}/balance", scope: "write", description: "Share balance to own sub-agent. Body: amount, note." },
  { method: "GET", path: "/occupations", scope: "read", description: "Occupations with category_id. With ?passenger_id= the live list for that passenger." },
  { method: "GET", path: "/available-dates", scope: "read", description: "Live dates[{date,city}] pairs. Query: category_id, optional city." },
  { method: "GET", path: "/result-check", scope: "read", description: "Exam result/status. Query: passenger_id, optional reservation_id." },
  { method: "POST", path: "/searches", scope: "booking", description: "Search seats. Body: category_id, city, exam_date. Optional passenger_id/language_code for a bookable session_token. Poll GET /searches/{id}. Uses one search count." },
  { method: "GET", path: "/searches/{id}", scope: "read", description: "Result of a previous search." },
  { method: "POST", path: "/searches/reset", scope: "booking", description: "Buy a new search count (Reset Search Count price, balance gated, deducted once)." },
  { method: "GET", path: "/passengers", scope: "read", description: "List saved SVP passengers (no passwords/tokens)." },
  { method: "POST", path: "/passengers", scope: "write", description: "Add passenger. Body: email, password. Starts connect; poll passenger login.status." },
  { method: "POST", path: "/passengers/token", scope: "write", description: "Add passenger with an SVP token. Body: email, password, token. Token is validated live and stored server-side only." },
  { method: "GET", path: "/passengers/{id}", scope: "read", description: "One passenger with login.status connecting/otp_required/connected/failed." },
  { method: "POST", path: "/passengers/{id}", scope: "write", description: "Change passenger name/phone/passport/email." },
  { method: "POST", path: "/passengers/{id}/delete", scope: "write", description: "Delete saved passenger from VEO (Qiwa account untouched)." },
  { method: "POST", path: "/passengers/{id}/connect", scope: "write", description: "Start SVP login again (fresh code to email)." },
  { method: "POST", path: "/passengers/{id}/otp", scope: "write", description: "Send the OTP code. Body: code. Manual code only; poll login.status connected." },
  { method: "POST", path: "/passengers/{id}/connect-token", scope: "write", description: "Connect passenger with an SVP token. Body: token." },
  { method: "POST", path: "/passengers/{id}/disconnect", scope: "write", description: "Log out of SVP (saved password stays for reconnect)." },
  { method: "GET", path: "/passengers/{id}/bookings", scope: "read", description: "Bookings at SVP for this passenger, with credits." },
  { method: "POST", path: "/bookings/prepare", scope: "booking", description: "Prepare. Body: passenger_id, session_token, type new|reschedule|credit, occupation_id for new or reservation_id otherwise. Returns prepare_token/order_id." },
  { method: "POST", path: "/bookings", scope: "booking", description: "Book. Body: prepare_token with Idempotency-Key: prepare_token; poll GET /bookings/{order}. Legacy method=credit|payment|reschedule remains for dashboard flows." },
  { method: "GET", path: "/bookings/{order}", scope: "read", description: "Result of a booking order (refreshes payment/credit proof)." },
  { method: "POST", path: "/passengers/{id}/bookings/{reservation}/cancel", scope: "booking", description: "Cancel a VEO booking. Body: reason." },
  { method: "GET", path: "/passengers/{id}/bookings/{reservation}/ticket", scope: "read", description: "Ticket PDF (binary; ?format=json for base64). Paid/confirmed proof required." },
  { method: "GET", path: "/passengers/{id}/bookings/{reservation}/certificate", scope: "read", description: "Certificate PDF for a passed booking (Certificate price gate, deducted once)." },
  { method: "GET", path: "/registrations", scope: "read", description: "SVP registrations with run state and Confirmation ID when real." },
  { method: "POST", path: "/registrations", scope: "write", description: "Create SVP registration entry (SVP Registration price gate). Defaults Bangladesh/Yopmail." },
  { method: "POST", path: "/registrations/{id}/make", scope: "write", description: "Start real Qiwa registration validate; stops at manual OTP or honest captcha block." },
  { method: "POST", path: "/registrations/{id}/otp", scope: "write", description: "Submit manual 6-digit OTP; Success only on real Qiwa Confirmation ID." },
];

export function agentApiDocs(baseUrl: string) {
  return {
    name: "VEO GLOBAL Agent API",
    base_url: `${baseUrl.replace(/\/+$/, "")}${AGENT_API_BASE}`,
    authentication:
      "Send your key as an Authorization: Bearer <key> header with every call. Keep the key private and use it only on your own server: anybody who has it can spend your balance.",
    sub_agent_header:
      "Optional X-Sub-Agent: <sub-agent id> scopes calls to one of your own sub-agents.",
    format: "JSON both directions. Dates YYYY-MM-DD. Amounts in BDT.",
    endpoints: AGENT_API_ENDPOINTS.map((e) => ({
      method: e.method,
      path: e.path,
      scope: e.scope,
      description: e.description,
    })),
  };
}

export function agentApiDocsHtml(baseUrl: string): string {
  const docs = agentApiDocs(baseUrl);
  const rows = docs.endpoints
    .map(
      (e) =>
        `<tr><td><b>${e.method}</b></td><td><code>${e.path}</code></td><td>${e.scope}</td><td>${e.description}</td></tr>`,
    )
    .join("\n");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>VEO GLOBAL Agent API Docs</title><style>body{font-family:system-ui,sans-serif;margin:32px;color:#0a1f45}code{background:#eef4ff;padding:2px 6px;border-radius:6px}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #dbe4f3;padding:8px;text-align:left;vertical-align:top}</style></head><body><h1>VEO GLOBAL Agent API</h1><p>Base URL: <code>${docs.base_url}</code></p><p>${docs.authentication}</p><p>${docs.sub_agent_header}</p><p>${docs.format}</p><table><thead><tr><th>Method</th><th>Path</th><th>Scope</th><th>Description</th></tr></thead><tbody>${rows}</tbody></table></body></html>`;
}
