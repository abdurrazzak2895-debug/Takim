import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  AGENT_API_ENDPOINTS,
  agentApiDocs,
  agentApiScopeFor,
  buildExternalApiRequest,
  generateAgentApiKey,
  hashAgentApiKey,
  isAgentApiKeyShape,
  normalizeExternalApiBase,
  sanitizeAgentApiValue,
} from "../src/agent-api";
import { resolveServicePrice, serviceBalanceGate, serviceBalanceGateMessage } from "../src/service-balance";

const actions = readFileSync(new URL("../src/actions.ts", import.meta.url), "utf8");
const app = readFileSync(new URL("../../client/src/App.tsx", import.meta.url), "utf8");
const routes = readFileSync(new URL("../src/agent-api-routes.ts", import.meta.url), "utf8");
const index = readFileSync(new URL("../index.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../../drizzle/0032_agent_api.sql", import.meta.url), "utf8");

describe("VEO Agent API", () => {
  test("key shape/hash/prefix, plain key not hash", async () => {
    const { key, prefix } = generateAgentApiKey();
    expect(isAgentApiKeyShape(key)).toBe(true);
    expect(prefix).toBe(key.slice(0, 12));
    const hash = await hashAgentApiKey(key);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hash).not.toContain(key);
  });
  test("scopes and docs cover t2hub-style endpoints", () => {
    expect(agentApiScopeFor("GET", "/account")).toBe("read");
    expect(agentApiScopeFor("POST", "/searches")).toBe("booking");
    expect(agentApiScopeFor("POST", "/passengers")).toBe("write");
    const paths = AGENT_API_ENDPOINTS.map((e) => `${e.method} ${e.path}`);
    for (const p of ["GET /account","POST /searches","POST /passengers","POST /bookings/prepare","POST /bookings","GET /bookings/{order}","GET /passengers/{id}/bookings/{reservation}/ticket","GET /passengers/{id}/bookings/{reservation}/certificate","POST /registrations/{id}/otp"]) expect(paths).toContain(p);
    expect(agentApiDocs("https://veoglobal.site").base_url).toBe("https://veoglobal.site/api/takamol/agent/v1");
  });
  test("external t2hub request puts key only in header and validates base", () => {
    const req = buildExternalApiRequest({ baseUrl: "https://t2hub.app/api/takamol/agent/v1", apiKey: "secret-test", method: "GET", path: "/account", subAgent: 7 });
    expect(req.url).not.toContain("secret-test");
    expect(req.init.headers.Authorization).toBe("Bearer secret-test");
    expect(req.init.headers["X-Sub-Agent"]).toBe("7");
    expect(() => normalizeExternalApiBase("http://example.com")).toThrow();
    expect(() => normalizeExternalApiBase("https://example.com/?key=x")).toThrow();
  });
  test("sanitizer strips backend secrets", () => {
    expect(sanitizeAgentApiValue({ centre: "X", token: "t", nested: { password: "p", seats: 2, session_id: "s" } })).toEqual({ centre: "X", nested: { seats: 2 } });
  });
  test("wiring: routes, migration, admin UI, encrypted t2hub config", () => {
    expect(index).toContain("handleAgentApi");
    expect(migration).toContain("agent_api_keys");
    expect(migration).toContain("external_api_configs");
    expect(actions).toContain("createAgentApiKey");
    expect(actions).toContain("revokeAgentApiKey");
    expect(actions).toContain("saveT2hubApiConfig");
    expect(actions).toContain("paccoEncryptPassword");
    expect(app).toContain("Agent API");
    expect(routes).toContain("X-Sub-Agent");
  });
});

describe("SVP login/registration fixes", () => {
  test("real Qiwa pending password encrypted, body-error and 6-digit OTP", () => {
    expect(actions).toContain("loginPassword: await paccoEncryptPassword");
    expect(actions).not.toContain("loginPassword: args.password");
    expect(actions).toContain("function qiwaOk");
    expect(actions).toContain("regex(/^\\d{6}$/");
    expect(actions).toContain("paccoQiwaResend");
    expect(app).toContain("api.paccoQiwaResend");
  });
  test("login chain stops on captcha/rate/server and manual OTP stays manual", () => {
    expect(app).toContain("api.qiwaLoginStart");
    expect(actions).toContain("loginFailureCanFallThrough");
    expect(actions).toContain("if (!loginFailureCanFallThrough(pacco))");
    expect(actions).toContain("Auto code off ache");
    expect(actions).not.toContain("paccoDakBoxOtp");
    expect(app).not.toContain("Auto-refresh");
  });
  test("registration list server pagination/docs-on-demand and honest labels", () => {
    expect(actions).toContain("hasPassportDoc: Boolean(r.passportDocUrl)");
    expect(actions).toContain('passportDocUrl: ""');
    expect(app).toContain("openRegDetail");
    expect(app).toContain("Uploaded — OCR not run");
    expect(app).toContain("Registrations load hoi nai");
  });
  test("disabled service does not masquerade as insufficient fund", () => {
    const gate = serviceBalanceGate({ balance: 200000, price: resolveServicePrice("only-apppayment", [{ service: "Only AppPayment", price: 20, enabled: false }]) });
    expect(gate.reason).toBe("disabled");
    expect(serviceBalanceGateMessage(gate)).toStartWith("Service disabled");
    expect(serviceBalanceGateMessage(gate)).not.toStartWith("Insufficient fund");
  });
});

describe("exam booking audit fixes", () => {
  test("hyperpay/return URL, reserve claim, credit/native/ticket guards", () => {
    expect(actions).toContain("safeHyperpayUrl");
    expect(actions).toContain("assertSafeReturnUrl(args.returnUrl)");
    expect(actions).toContain("claimSelectionRef(requestArgs.selectionRef");
    expect(actions).toContain("Only a pending reserved booking can apply credit");
    expect(actions).toContain("Centre live verify hoi nai — credit use hobe na");
    expect(actions).not.toContain("ticketId = ticketId ?? paccIdStr(root.id)");
    expect(actions).not.toContain("patch.city = d.testCenterCity");
    expect(app).toContain("nativePendingConfirm !== nativeKey");
  });
});
