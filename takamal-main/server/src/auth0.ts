import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";

// Public SPA identifiers. No client secret is needed for authorization code + PKCE.
const issuer = "https://dev-tl2nro4digl6fxpe.us.auth0.com/";
const client = "kRsoKnR0Ezgk9bkjyYz2Ti2SUrYB2w23";
const redirect = "https://takamal-production.up.railway.app/login";
const keys = createRemoteJWKSet(new URL(".well-known/jwks.json", issuer));
const random = () => randomBytes(32).toString("base64url");
const binding = (token?: string) => token ? createHash("sha256").update(token).digest("hex") : null;
const flows = new Map<string, { verifier: string; state: string; nonce: string; session: string | null }>();
const links = new Map<string, string>();

function remember<T>(store: Map<string,T>, value: T): string {
  if (store.size >= 4096) throw new Error("Too many pending sign-ins. Try later.");
  const id = random();
  store.set(id, value);
  setTimeout(() => store.delete(id), 300000).unref();
  return id;
}

export function startAuth0(token?: string) {
  const verifier = random(), nonce = random(), state = random();
  const url = new URL("authorize", issuer);
  url.search = new URLSearchParams({
    client_id: client, redirect_uri: redirect, response_type: "code",
    scope: "openid email", prompt: "login", state, nonce,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  }).toString();
  return { url: url.href, flow: remember(flows, { verifier, nonce, state, session: binding(token) }) };
}

export async function finishAuth0(flow: string, state: string, code: string, token?: string) {
  const pending = flows.get(flow);
  flows.delete(flow);
  if (!pending || pending.state !== state || pending.session !== binding(token)) throw new Error("Invalid or expired Auth0 sign-in.");
  try {
    const response = await fetch(issuer + "oauth/token", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(12000),
      body: new URLSearchParams({
        grant_type: "authorization_code", client_id: client, redirect_uri: redirect,
        code, code_verifier: pending.verifier,
      }),
    });
    if (!response.ok) throw new Error();
    const data = await response.json() as {id_token?: string};
    if (!data.id_token) throw new Error();
    const { payload } = await jwtVerify(data.id_token, keys, {
      algorithms: ["RS256"], issuer, audience: client, maxTokenAge: "5m",
      requiredClaims: ["sub", "exp", "nonce"],
    });
    if (payload.nonce !== pending.nonce || typeof payload.sub !== "string" || !payload.sub ||
        payload.aud !== client || (payload.azp !== undefined && payload.azp !== client)) throw new Error();
    return payload.sub;
  } catch {
    throw new Error("Could not verify Auth0 sign-in. Try again or use your mobile number.");
  }
}

export function issueLink(subject: string) {
  return remember(links, subject);
}

export function consumeLink(ticket: string) {
  const subject = links.get(ticket);
  links.delete(ticket);
  if (!subject) throw new Error("Auth0 link expired. Start again.");
  return subject;
}

let discoveryValidUntil = 0;
export async function checkAuth0Issuer() {
  if (Date.now() < discoveryValidUntil) return;
  try {
    const response = await fetch(issuer + ".well-known/openid-configuration", {
      redirect: "error", signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw new Error();
    const metadata = await response.json() as Record<string, unknown>;
    if (metadata.issuer !== issuer || metadata.authorization_endpoint !== issuer + "authorize" ||
        metadata.token_endpoint !== issuer + "oauth/token" || metadata.jwks_uri !== issuer + ".well-known/jwks.json")
      throw new Error();
    discoveryValidUntil = Date.now() + 300000;
  } catch {
    throw new Error("Auth0 is unavailable. Use your mobile number to log in.");
  }
}
