import { dashboardCallback, paccSsoAvailability } from "../src/pacc-init";
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Actions } from "../src/actions";
import * as schema from "../src/schema";

const MOCK_PASSWORD = "mock-phone-password";

function makeDb() {
  const sqlite = new Database(":memory:");
  const dir = join(import.meta.dir, "..", "..", "drizzle");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(join(dir, file), "utf8");
    for (const stmt of sql.split("--> statement-breakpoint")) {
      if (stmt.trim()) sqlite.exec(stmt);
    }
  }
  return drizzle(sqlite, { schema });
}

function ctx(db: ReturnType<typeof makeDb>, ip = "192.0.2.50") {
  return { db: (() => db) as never, invalidateQueries: () => {}, clientIp: ip };
}
test("PACC SSO validates redirects and state, verifies profile and consumes the callback once", async () => {
  const db = makeDb();
  const context = ctx(db);
  const {token} = await Actions.register.handler(context, {
    name:"Local Admin", phoneNumber:"01712345678", password:MOCK_PASSWORD, confirmPassword:MOCK_PASSWORD,
  });
  const previous = process.env.PACC_SSO_ORIGIN;
  const previousCallback = process.env.PACC_SSO_CALLBACK_URL;
  const dashboardOrigin = "https://dashboard.example";
  const registeredCallback = dashboardOrigin + "/auth/pacc_sso/callback";
  let callback = registeredCallback;
  const original = globalThis.fetch;
  const state = crypto.randomUUID();
  const code = "mock-code";
  const access = "mock-access-token-for-local-testing-only";
  let origin = "https://unexpected.example";
  const requests: string[] = [];
  globalThis.fetch = (async (input, init) => {
    const path = new URL(String(input)).pathname;
    requests.push(path);
    if (path.endsWith("/auth/pacc_sso/init")) return Response.json({authorize_url:origin+"/login?state="+state+"&redirect_uri="+encodeURIComponent(callback)});
    if (path.endsWith("/auth/pacc_sso/callback") && init?.method === "POST" &&
        init.body === JSON.stringify({code,state})) return Response.json({access_token:access});
    if (path.endsWith("/individual_labor_space/profile") &&
        new Headers(init?.headers).get("authorization") === "Bearer "+access)
      return Response.json({email:"candidate@example.com",full_name:"Test Candidate"});
    return new Response(null,{status:401});
  }) as typeof fetch;
  try {
    process.env.PACC_SSO_ORIGIN = "https://login.example";
    process.env.PACC_SSO_CALLBACK_URL = registeredCallback;
    const otherOrigin = "https://other-dashboard.example";
    expect(await Actions.paccSsoStatus.handler(context, { token, dashboardOrigin: otherOrigin }))
      .toEqual({ enabled: false, message: expect.stringContaining("registered PACC callback domain") });
    expect(await Actions.paccSsoStatus.handler(context, { token, dashboardOrigin }))
      .toEqual({ enabled: true, message: null });
    await expect(Actions.paccSsoStart.handler(context, { token, dashboardOrigin: otherOrigin }))
      .rejects.toThrow("registered PACC callback domain");
    expect(requests).toHaveLength(0);

    const start = () => Actions.paccSsoStart.handler(context, { token, dashboardOrigin });
    await expect(start()).rejects.toThrow("Unexpected");
    origin = process.env.PACC_SSO_ORIGIN;
    callback = "https://provider.example/auth/callback";
    await expect(start()).rejects.toThrow("exact callback");
    callback = registeredCallback;
    expect((await start()).state).toBe(state);
    const finish = (value:string) => Actions.paccSsoFinish.handler(context,{token,code,state:value});
    await expect(finish("wrong")).rejects.toThrow("Invalid");
    const result = await finish(state);
    expect(result.email).toBe("candidate@example.com");
    expect(JSON.stringify(result)).not.toContain(access);
    expect((await db.select().from(schema.qiwaCredentials))[0]?.token).toBe(access);
    await expect(finish(state)).rejects.toThrow("Invalid");
    expect(requests.length).toBe(5);
  } finally {
    if (previousCallback === undefined) delete process.env.PACC_SSO_CALLBACK_URL;
    else process.env.PACC_SSO_CALLBACK_URL = previousCallback;
    globalThis.fetch = original;
    if (previous === undefined) delete process.env.PACC_SSO_ORIGIN;
    else process.env.PACC_SSO_ORIGIN = previous;
  }
});


test("Railway callback uses the public domain or an explicit HTTPS override", () => {
  const railway = { RAILWAY_PUBLIC_DOMAIN: "takamal-production.up.railway.app" };
  expect(dashboardCallback(railway)).toBe("https://takamal-production.up.railway.app/auth/pacc_sso/callback");
  const custom = "https://dashboard.example/auth/pacc_sso/callback";
  expect(dashboardCallback({ ...railway, PACC_SSO_CALLBACK_URL: custom })).toBe(custom);
  expect(dashboardCallback({ ...railway, PACC_SSO_CALLBACK_URL: "http://dashboard.example/auth/pacc_sso/callback" })).toBeUndefined();
  expect(dashboardCallback({ RAILWAY_PUBLIC_DOMAIN: "example.com@other.example" })).toBeUndefined();
  expect(dashboardCallback({})).toBeUndefined();
});

test("PACC sign-in stays unavailable until the configured origin and callback are valid", () => {
  const env = { RAILWAY_PUBLIC_DOMAIN: "takamal-production.up.railway.app" };
  const dashboard = "https://" + env.RAILWAY_PUBLIC_DOMAIN;
  expect(paccSsoAvailability(dashboard, env).enabled).toBe(false);
  for (const origin of ["http://provider.example", "https://provider.example/authorize", "https://user@provider.example"]) {
    expect(paccSsoAvailability(dashboard, { ...env, PACC_SSO_ORIGIN: origin }).enabled).toBe(false);
  }
  expect(paccSsoAvailability(dashboard, { ...env, PACC_SSO_ORIGIN: "https://provider.example" }))
    .toEqual({ enabled: true, message: null });
});

test("private labor_sso is owner-scoped and distinguishes missing results from disabled", async () => {
  const db = makeDb();
  const context = ctx(db);
  const {token, user} = await Actions.register.handler(context, {
    name: "Test owner", phoneNumber: "01712345678", password: MOCK_PASSWORD, confirmPassword: MOCK_PASSWORD,
  });
  const [own, other, expired] = await db.insert(schema.qiwaCredentials).values(
    [user.id, user.id + 1, user.id].map((userId, i) => ({
      userId, email: "local"+i+"@example.org", passwordEnc: "", token: i === 2 ? null : "local-test",
    }))
  ).returning();
  const check = (credentialId: number) => Actions.candidateLaborSso.handler(context, {token, credentialId});
  let calls = 0, status = 200;
  let state: unknown;
  const original = globalThis.fetch;
  globalThis.fetch = (async (input, init) => {
    calls++;
    if (!String(input).includes("/flipper/feature_flags?") || init?.method !== "GET" ||
        init.redirect !== "error" || new Headers(init.headers).get("authorization") !== "Bearer local-test")
      throw new Error("Unexpected private request");
    return Response.json({feature_flags: [{name: "unrelated", state: "true"},
      {name: "labor_sso", state}]}, {status});
  }) as typeof fetch;
  try {
    await expect(check(other!.id)).rejects.toThrow("Candidate not found");
    expect(await check(expired!.id)).toEqual({status:"no_session"});
    expect(calls).toBe(0);
    expect(await check(own!.id)).toEqual({status:"unknown"});
    state = "false";
    expect(await check(own!.id)).toEqual({status:"disabled"});
    state = "true";
    expect(await check(own!.id)).toEqual({status:"enabled"});
    status = 403;
    expect(await check(own!.id)).toEqual({status:"unknown"});
    status = 401;
    expect(await check(own!.id)).toEqual({status:"no_session"});
  } finally { globalThis.fetch = original; }
});
