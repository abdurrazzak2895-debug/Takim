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
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { createHash } from "node:crypto";
import { startAuth0 } from "../src/auth0";

test("Auth0 code flow links once after password verification and enforces status", async () => {
  const db = makeDb();
  const context = ctx(db);
  const creds = {phoneNumber:"01712345678",password:MOCK_PASSWORD};
  const account = await Actions.register.handler(context, {
    ...creds, name:"Local Admin", confirmPassword:MOCK_PASSWORD,
  });
  const {publicKey, privateKey} = await generateKeyPair("RS256");
  const jwk = await exportJWK(publicKey);
  let auth = startAuth0();
  let subject = "auth0|test";
  let wrongNonce = false;
  const original = globalThis.fetch;
  globalThis.fetch = (async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname !== "dev-tl2nro4digl6fxpe.us.auth0.com") throw new Error("Unexpected host");
    if (url.pathname === "/.well-known/openid-configuration") return Response.json({
      issuer: url.origin + "/", authorization_endpoint: url.origin + "/authorize",
      token_endpoint: url.origin + "/oauth/token", jwks_uri: url.origin + "/.well-known/jwks.json",
    });
    if (url.pathname === "/.well-known/jwks.json") return Response.json({keys:[{...jwk,kid:"local"}]});
    const params = new URL(auth.url).searchParams;
    const form = new URLSearchParams(String(init?.body));
    const challenge = createHash("sha256").update(form.get("code_verifier")!).digest("base64url");
    if (url.pathname !== "/oauth/token" || challenge !== params.get("code_challenge") ||
        form.get("redirect_uri") !== "https://takamal-production.up.railway.app/login")
      throw new Error("Invalid code exchange");
    const id_token = await new SignJWT({nonce:wrongNonce ? "bad" : params.get("nonce")})
      .setProtectedHeader({alg:"RS256",kid:"local"}).setIssuer(url.origin+"/")
      .setAudience(form.get("client_id")!).setSubject(subject).setIssuedAt()
      .setExpirationTime("2m").sign(privateKey);
    return Response.json({id_token});
  }) as typeof fetch;
  const finish = (state = new URL(auth.url).searchParams.get("state")!) =>
    Actions.auth0Finish.handler(context,{code:"local",state,flow:auth.flow});
  try {
    await expect(finish("bad")).rejects.toThrow("expired");
    auth = startAuth0();
    wrongNonce = true;
    await expect(finish()).rejects.toThrow("verify");
    wrongNonce = false;
    auth = startAuth0();
    const {link,token} = await finish();
    expect(token).toBeUndefined();
    expect(link).toBeTruthy();
    await expect(finish()).rejects.toThrow("expired");
    await expect(Actions.login.handler(context,{...creds,password:"wrong",auth0Link:link})).rejects.toThrow("Wrong password");
    expect(await db.select().from(schema.auth0Links)).toHaveLength(0);
    const linked = await Actions.login.handler(context,{...creds, auth0Link:link});
    expect(linked.user.id).toBe(account.user.id);
    await expect(Actions.login.handler(context,{...creds, auth0Link:link})).rejects.toThrow("expired");
    auth = startAuth0();
    const result = await finish();
    expect(result.token).toBeTruthy();
    expect((await db.select().from(schema.sessions)).find(s=>s.token===result.token)?.userId).toBe(account.user.id);
    const agent = await Actions.register.handler(context, {
      ...creds, phoneNumber:"01712345679", name:"Local Agent", confirmPassword:MOCK_PASSWORD,
    });
    const status = () => Actions.auth0LinkStatus.handler(context, {token:agent.token});
    const start = (password = MOCK_PASSWORD) =>
      Actions.auth0LinkStart.handler(context, {token:agent.token, password});
    const complete = (session = agent.token) => Actions.auth0LinkFinish.handler(context, {
      token:session, code:"local", state:new URL(auth.url).searchParams.get("state")!, flow:auth.flow,
    });
    expect((await status()).linked).toBe(false);
    await expect(start("incorrect")).rejects.toThrow("Incorrect");
    auth = await start();
    await expect(complete(account.token)).rejects.toThrow("expired");
    auth = await start();
    await expect(finish()).rejects.toThrow("expired");
    auth = startAuth0();
    await expect(complete()).rejects.toThrow("expired");
    auth = await start();
    await expect(complete()).rejects.toThrow("already linked");
    expect((await status()).linked).toBe(false);
    subject = "auth0|agent";
    const sessionsBefore = await db.select().from(schema.sessions);
    auth = await start();
    expect((await complete()).linked).toBe(true);
    expect((await status()).linked).toBe(true);
    expect(await db.select().from(schema.sessions)).toEqual(sessionsBefore);
    await expect(complete()).rejects.toThrow("expired");
    subject = "auth0|replacement";
    auth = await start();
    await expect(complete()).rejects.toThrow("already linked");
    subject = "auth0|agent";
    auth = startAuth0();
    const agentLogin = await finish();
    expect((await db.select().from(schema.sessions)).find(s=>s.token===agentLogin.token)?.userId).toBe(agent.user.id);
    await db.update(schema.users).set({status:"suspended"});
    auth = startAuth0();
    await expect(finish()).rejects.toThrow("unavailable");
  } finally { globalThis.fetch = original; }
});
