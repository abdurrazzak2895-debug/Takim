import { z } from "zod";

const initResponse = z.object({
  url: z.string().optional(),
  redirect_url: z.string().optional(),
  authorization_url: z.string().optional(),
  authorize_url: z.string().optional(),
});

export function inspectPaccInit(data: unknown): URL {
  const parsed = initResponse.safeParse(data);
  const raw = parsed.success && (parsed.data.authorize_url || parsed.data.authorization_url || parsed.data.redirect_url || parsed.data.url);
  if (!raw || !URL.canParse(raw)) throw new Error("PACC did not return a sign-in URL.");
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password)
    throw new Error("Unexpected PACC sign-in URL.");
  return url;
}

// Only use deployment configuration. The request Host header is untrusted.
export function dashboardCallback(env: {
  [key: string]: string | undefined;
  RAILWAY_PUBLIC_DOMAIN?: string;
  PACC_SSO_CALLBACK_URL?: string;
} = process.env): string | undefined {
  const path = "/auth/pacc_sso/callback";
  const domain = env.RAILWAY_PUBLIC_DOMAIN;
  const configured = env.PACC_SSO_CALLBACK_URL ??
    (domain && /^[a-z0-9.-]+$/.test(domain) ? "https://" + domain + path : undefined);
  if (!configured || !URL.canParse(configured)) return;
  const url = new URL(configured);
  if (url.protocol === "https:" && configured === url.origin + path) return configured;
}

function paccSsoOrigin(env: Record<string, string | undefined>): string | undefined {
  const raw = env.PACC_SSO_ORIGIN?.trim();
  if (!raw || !URL.canParse(raw)) return;
  const url = new URL(raw);
  if (url.protocol === "https:" && url.origin === raw) return raw;
}

export function paccSsoAvailability(
  dashboardOrigin?: string,
  env: Record<string, string | undefined> = process.env,
): { enabled: boolean; message: string | null } {
  const callback = dashboardCallback(env);
  if (!paccSsoOrigin(env) || !callback) {
    return { enabled: false, message: "PACC SSO needs a provider-approved sign-in origin and callback." };
  }
  // A caller-supplied origin is used only as a compatibility check.
  // The configured callback remains the sole authority.
  if (dashboardOrigin !== undefined && dashboardOrigin !== new URL(callback).origin) {
    return { enabled: false, message: "Open the dashboard on its registered PACC callback domain to sign in." };
  }
  return { enabled: true, message: null };
}

export function validatePaccInit(url: URL): string {
  const state = url.searchParams.get("state");
  const callback = dashboardCallback();
  if (!callback || url.searchParams.getAll("redirect_uri").length !== 1 ||
      url.searchParams.get("redirect_uri") !== callback)
    throw new Error("PACC must register this dashboard's exact callback URL before sign-in.");
  if (url.origin !== paccSsoOrigin(process.env) ||
      !state || state.length > 2048 || url.searchParams.getAll("state").length !== 1)
    throw new Error("Unexpected PACC sign-in URL or missing state.");
  return state;
}
