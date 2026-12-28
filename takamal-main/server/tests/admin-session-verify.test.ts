import { AdminCollection } from "../src/admin-collection";
import { Database } from "bun:sqlite";
import { expect, mock, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Actions } from "../src/actions";
import { issueSelectionRef } from "../src/browser-response";
import * as schema from "../src/schema";
import type { Ctx } from "../src/sdk";

const centreName = "Arkan Al-Taameer for professional classification - Dhaka";
const date = "2099-12-24";
const accountTokens = { admin: "test-admin-qiwa", agent: "test-agent-qiwa" };
const adminToken = "test-admin-session";
const session = { id: 9001, date, time: "04:00", test_center: { name: centreName }, available_seats: 0 };

function fixture() {
  const sqlite = new Database(":memory:");
  const migrations = new URL("../../drizzle/", import.meta.url);
  for (const file of readdirSync(migrations).filter((file) => file.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(new URL(file, migrations), "utf8"));
  }
  const db = drizzle(sqlite, { schema });
  const ctx: Ctx = { db: <T>() => db as ReturnType<Ctx["db"]> & { __schema?: T }, invalidateQueries() {} };
  for (const [id, role, token] of [
    [1, "admin", adminToken], [2, "agent", "test-agent-session"], [3, "sub_agent", "test-sub-agent-session"],
  ] as const) {
    db.insert(schema.users).values({ id, role, username: role, name: role, passwordHash: "fixture", passwordSalt: "fixture" }).run();
    db.insert(schema.sessions).values({ userId: id, token }).run();
  }
  db.insert(schema.qiwaCredentials).values([
    { id: 1, userId: 1, name: "Admin Qiwa", email: "admin@example.invalid", passwordEnc: "fixture", token: accountTokens.admin },
    { id: 2, userId: 2, name: "Agent Qiwa", email: "agent@example.invalid", passwordEnc: "fixture", token: accountTokens.agent },
    { id: 3, userId: 1, name: "T2Hub", provider: "t2hub", email: "hub@example.invalid", passwordEnc: "fixture", token: "test-t2hub" },
    { id: 4, userId: 1, name: "Expired Qiwa", email: "expired@example.invalid", passwordEnc: "fixture", token: "test-expired", tokenExpiresAt: new Date(0) },
  ]).run();
  const saved = {
    source: "admin_centre_store", testCenterName: centreName, occupationId: "2351",
    categoryId: 234, date, time: "04:00", city: "Dhaka", availableSeats: 27,
  };
  db.insert(schema.examSessions).values([
    { ...saved, session: "9001" },
    { ...saved, session: "9002", time: "06:00" },
    { ...saved, session: "import:khulna", city: "Khulna" },
  ]).run();
  return { db, ctx, sqlite };
}

test("opening Admin Session Load makes zero upstream calls and a click checks the exact row with the admin account", async () => {
  const { ctx, db, sqlite } = fixture();
  const original = globalThis.fetch;
  const upstream = mock(async (_url: RequestInfo | URL, _options?: RequestInit) =>
    Response.json({ exam_session: session }));
  globalThis.fetch = upstream as unknown as typeof fetch;
  try {
    const data = await Actions.adminCentreStoreStatus.handler(ctx, { token: adminToken });
    expect(upstream).toHaveBeenCalledTimes(0);
    expect(data.candidates.map((account) => account.name)).toEqual(["Admin Qiwa"]);
    expect(data.loadedSessions).toHaveLength(3);
    const row = data.loadedSessions.find((item) => item.searchCity === "Dhaka" && item.time === "04:00")!;
    expect(row).toMatchObject({ centreName, savedSeats: 27, availableSeats: null });
    const request = { token: adminToken, manual: true as const, selectionRef: row.selectionRef, accountRef: data.candidates[0]!.accountRef };

    for (const token of ["test-agent-session", "test-sub-agent-session"]) {
      await expect(Actions.adminSessionLoadVerify.handler(ctx, { ...request, token })).rejects.toThrow("Admin access required");
    }
    const wrongAccount = issueSelectionRef({ kind: "admin-qiwa", userId: 1, credentialId: 2 });
    await expect(Actions.adminSessionLoadVerify.handler(ctx, { ...request, accountRef: wrongAccount })).rejects.toThrow("active Admin Qiwa account");
    expect(upstream).toHaveBeenCalledTimes(0);

    const result = await Actions.adminSessionLoadVerify.handler(ctx, request);
    expect(result).toMatchObject({ saved: true, seats: 0 });
    expect(upstream).toHaveBeenCalledTimes(1);
    const [url, options] = upstream.mock.calls[0]!;
    expect(new URL(String(url)).pathname).toEndWith("/individual_labor_space/exam_sessions/9001");
    expect(options?.method).toBe("GET");
    expect(new Headers(options?.headers).get("Authorization")).toBe(`Bearer ${accountTokens.admin}`);
    const stored = db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9001")).get();
    expect(stored).toMatchObject({ availableSeats: 0, seatsUpdatedAt: result.checkedAt });
    const refreshed = await Actions.adminCentreStoreStatus.handler(ctx, { token: adminToken });
    expect(refreshed.loadedSessions.find(item => item.savedSeatsAt === result.checkedAt)?.savedSeats).toBe(0);
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9002")).get()?.availableSeats).toBe(27);

    upstream.mockImplementation(async () => Response.json({}, { status: 401 }));
    await expect(Actions.adminSessionLoadVerify.handler(ctx, request)).rejects.toThrow("Reconnect the selected Admin Qiwa account");
    expect(upstream).toHaveBeenCalledTimes(2);
    upstream.mockImplementation(async () => Response.json({}, { status: 429 }));
    await expect(Actions.adminSessionLoadVerify.handler(ctx, request)).rejects.toThrow("rate-limiting");
    expect(upstream).toHaveBeenCalledTimes(3);
  } finally {
    globalThis.fetch = original;
    sqlite.close();
  }
});

test("live Admin search lists slots without saving and resolves only the clicked slot", async () => {
  const { ctx, db, sqlite } = fixture();
  db.insert(schema.occupations).values({ paccId: "admin-live-test", name: "Test occupation", categoryId: 234 }).run();
  db.insert(schema.qiwaCredentials).values({
    id: 5, userId: 1, name: "Other Admin Qiwa", email: "other@example.invalid",
    passwordEnc: "fixture", token: "test-other-admin-qiwa",
  }).run();
  const original = globalThis.fetch;
  const upstream = mock(async (address: RequestInfo | URL, _options?: RequestInit) => {
    const request = new URL(String(address));
    if (request.pathname.endsWith("/exam_sessions")) {
      return Response.json({ data: {
        exam_sessions: [{ id: "selected-live-slot" }, { id: "other-live-slot" }, { id: "selected-live-slot" }],
        pagination: { current_page: 1, total_pages: 1 },
      } });
    }
    if (request.pathname.endsWith("/selected-live-slot")) {
      return Response.json({ exam_session: {
        ...session, id: "selected-live-slot", exam_session_id: 9315, date, time: "13:00",
      } });
    }
    return Response.json({}, { status: 404 });
  });
  globalThis.fetch = upstream as unknown as typeof fetch;
  try {
    const before = await Actions.adminCentreStoreStatus.handler(ctx, { token: adminToken });
    const accounts = Object.fromEntries(before.candidates.map(account => [account.name, account.accountRef]));
    const accountRef = accounts["Admin Qiwa"]!;
    const request = { token: adminToken, accountRef, occupationId: "admin-live-test", city: "Dhaka", date };
    await expect(Actions.adminSessionLoadSearch.handler(ctx, { ...request, token: "test-sub-agent-session" }))
      .rejects.toThrow("Admin access required");
    expect(upstream).toHaveBeenCalledTimes(0);

    const live = await Actions.adminSessionLoadSearch.handler(ctx, request);
    expect(live.sessions).toHaveLength(2);
    expect(JSON.stringify(live)).not.toContain("selected-live-slot");
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(db.select().from(schema.examSessions).all()).toHaveLength(3);
    const verify = { token: adminToken, accountRef, selectionRef: live.sessions[0]!.selectionRef, manual: true as const };
    await expect(Actions.adminSessionLoadVerify.handler(ctx, { ...verify, accountRef: accounts["Other Admin Qiwa"]! }))
      .rejects.toThrow("Search again using the selected Admin Qiwa account");
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(await Actions.adminSessionLoadVerify.handler(ctx, verify)).toMatchObject({ saved: true, seats: 0 });
    expect(upstream).toHaveBeenCalledTimes(2);
    expect(new URL(String(upstream.mock.calls[1]![0])).pathname).toEndWith("/selected-live-slot");
    expect(upstream.mock.calls.map(([, options]) => new Headers(options?.headers).get("Authorization")))
      .toEqual(["Bearer test-admin-qiwa", "Bearer test-admin-qiwa"]);
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9315")).get())
      .toMatchObject({ source: "admin_centre_store", date, availableSeats: 0, testCenterName: centreName });

    expect(await Actions.adminSessionLoadVerify.handler(ctx, { ...verify, selectionRef: live.sessions[1]!.selectionRef }))
      .toMatchObject({
        saved: false,
        seats: null,
        note: expect.stringContaining("Qiwa did not confirm an exact date, test centre, and time"),
      });
    expect(db.select().from(schema.examSessions).all()).toHaveLength(4);
    expect((await Actions.adminCentreStoreStatus.handler(ctx, { token: adminToken })).loadedSessions)
      .toEqual(expect.arrayContaining([expect.objectContaining({ centreName, savedSeats: 0 })]));
  } finally {
    globalThis.fetch = original;
    sqlite.close();
  }
});

test("one listed official slot can be saved using its exact centre directory ID", async () => {
  const { ctx, db, sqlite } = fixture();
  db.insert(schema.occupations).values({ paccId: "admin-directory-test", name: "Test occupation", categoryId: 234 }).run();
  const original = globalThis.fetch;
  const upstream = mock(async (address: RequestInfo | URL, _options?: RequestInit) => {
    const path = new URL(String(address)).pathname;
    if (path.endsWith("/exam_sessions")) return Response.json({
      exam_sessions: [{ id: 9320, date, time: "13:00", test_center_id: 812, available_seats: 5 }],
      pagination: { pages: 1 },
    });
    if (path.endsWith("/test_centers")) return Response.json({
      test_centers: [{ id: 811, name: "Other Centre" }, { id: 812, name: { en: centreName } }],
      pagination: { pages: 1 },
    });
    return Response.json({}, { status: 404 });
  });
  globalThis.fetch = upstream as unknown as typeof fetch;
  try {
    const token = adminToken;
    const { candidates } = await Actions.adminCentreStoreStatus.handler(ctx, { token });
    const accountRef = candidates[0]!.accountRef;
    const live = await Actions.adminSessionLoadSearch.handler(ctx, {
      token, accountRef, occupationId: "admin-directory-test", city: "Dhaka", date,
    });
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(await Actions.adminSessionLoadVerify.handler(ctx, {
      token, accountRef, selectionRef: live.sessions[0]!.selectionRef, manual: true,
    })).toMatchObject({ saved: true, seats: 5 });
    expect(upstream.mock.calls.map(([url]) => new URL(String(url)).pathname.split("/").at(-1)))
      .toEqual(["exam_sessions", "9320", "exam_sessions", "test_centers"]);
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9320")).get())
      .toMatchObject({ source: "admin_centre_store", testCenterName: centreName, availableSeats: 5 });
  } finally {
    globalThis.fetch = original;
    sqlite.close();
  }
});

test("admin live verify resolves a listed centre ID when session detail omits the centre", async () => {
  const { ctx, db, sqlite } = fixture();
  db.insert(schema.occupations).values({ paccId: "admin-site-id-test", name: "Test occupation", categoryId: 234 }).run();
  const original = globalThis.fetch;
  const paths: string[] = [];
  globalThis.fetch = (async (address: RequestInfo | URL) => {
    const url = new URL(String(address));
    paths.push(url.pathname.split("/").at(-1)!);
    if (url.pathname.endsWith("/exam_sessions")) return Response.json({
      exam_sessions: [{ id: 9340, date, test_center_id: 812, available_seats: 5 }],
      pagination: { pages: 1 },
    });
    if (url.pathname.endsWith("/9340")) return Response.json({ exam_session: {
      id: 9340, date, time: "13:00", available_seats: 5,
    } });
    if (url.pathname.endsWith("/test_centers")) return Response.json({
      test_centers: [{ id: 812, name: { en: centreName }, city: "Dhaka" }],
      pagination: { pages: 1 },
    });
    return Response.json({}, { status: 404 });
  }) as typeof fetch;
  try {
    const { candidates } = await Actions.adminCentreStoreStatus.handler(ctx, { token: adminToken });
    const live = await Actions.adminSessionLoadSearch.handler(ctx, {
      token: adminToken, accountRef: candidates[0]!.accountRef,
      occupationId: "admin-site-id-test", city: "Dhaka", date,
    });
    expect(live.sessions[0]).toMatchObject({ time: null, centreName: null });
    const result = await Actions.adminSessionLoadVerify.handler(ctx, {
      token: adminToken, accountRef: candidates[0]!.accountRef,
      selectionRef: live.sessions[0]!.selectionRef, manual: true,
    });
    expect(result).toMatchObject({ saved: true, seats: 5 });
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9340")).get())
      .toMatchObject({ testCenterId: 812, testCenterName: centreName, time: "01:00 PM" });
    expect(paths).toEqual(["exam_sessions", "9340", "test_centers"]);
  } finally {
    globalThis.fetch = original;
    sqlite.close();
  }
});

test("Qiwa placeholder is saved from one exact temporary-seat assignment", async () => {
  const { ctx, db, sqlite } = fixture();
  db.insert(schema.occupations).values({ paccId: "admin-placeholder-test", name: "Test occupation", categoryId: 234 }).run();
  const original = globalThis.fetch;
  const requests: { path: string; method: string; body: unknown }[] = [];
  globalThis.fetch = (async (address: RequestInfo | URL, options?: RequestInit) => {
    const url = new URL(String(address));
    requests.push({
      path: url.pathname.split("/").at(-1)!,
      method: options?.method ?? "GET",
      body: options?.body ? JSON.parse(String(options.body)) : null,
    });
    if (url.pathname.endsWith("/exam_sessions")) return Response.json({
      exam_sessions: [{
        id: 9350,
        date,
        test_center: { city: { en: "Dhaka" }, country: { en: "Bangladesh" } },
      }],
      pagination: { pages: 1 },
    });
    if (url.pathname.endsWith("/9350")) return Response.json({ exam_session: {
      id: 9999,
      date,
      time_zone_name: "Asia/Dhaka",
      status: "available",
      test_center: { city: { en: "Dhaka" }, country: { en: "Bangladesh" } },
    } });
    if (url.pathname.endsWith("/countries/78")) return Response.json({
      country: { targeted: true, load_balancer: true },
    });
    if (url.pathname.endsWith("/temporary_seats")) return Response.json({
      temporary_seat: {
        exam_session_id: 9360,
        exam_session: {
          id: 9360,
          date,
          time: "01:00 PM",
          available_seats: 4,
          test_center: { id: 812, name: { en: centreName }, city: { en: "Dhaka" } },
        },
      },
    });
    if (url.pathname.endsWith("/9360")) return Response.json({}, { status: 404 });
    return Response.json({}, { status: 404 });
  }) as typeof fetch;
  try {
    const { candidates } = await Actions.adminCentreStoreStatus.handler(ctx, { token: adminToken });
    const live = await Actions.adminSessionLoadSearch.handler(ctx, {
      token: adminToken,
      accountRef: candidates[0]!.accountRef,
      occupationId: "admin-placeholder-test",
      city: "Dhaka",
      date,
    });
    expect(live.sessions[0]).toMatchObject({ time: null, centreName: null });

    const result = await Actions.adminSessionLoadVerify.handler(ctx, {
      token: adminToken,
      accountRef: candidates[0]!.accountRef,
      selectionRef: live.sessions[0]!.selectionRef,
      manual: true,
    });
    expect(result).toMatchObject({
      saved: true,
      seats: 4,
      temporaryHoldCreated: true,
    });
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9360")).get())
      .toMatchObject({ date, time: "01:00 PM", testCenterName: centreName, availableSeats: 4 });
    const hold = requests.find(request => request.path === "temporary_seats");
    expect(hold?.method).toBe("POST");
    expect(hold?.body).toMatchObject({
      exam_session_id: ["9350"],
      category_id: 234,
      country_id: 78,
      methodology: "in_person",
    });
    expect(requests.filter(request => request.path === "temporary_seats")).toHaveLength(1);
    expect(requests.some(request => request.path.includes("exam_reservations") || request.path === "payments")).toBe(false);
  } finally {
    globalThis.fetch = original;
    sqlite.close();
  }
});

test("opaque Qiwa placeholder with a conflicting detail ID is verified by dated list before holding", async () => {
  const { ctx, db, sqlite } = fixture();
  db.insert(schema.occupations).values({ paccId: "admin-opaque-placeholder-test", name: "Test occupation", categoryId: 234 }).run();
  const original = globalThis.fetch;
  const requests: { path: string; method: string; body: unknown }[] = [];
  globalThis.fetch = (async (address: RequestInfo | URL, options?: RequestInit) => {
    const url = new URL(String(address));
    requests.push({
      path: url.pathname.split("/").at(-1)!,
      method: options?.method ?? "GET",
      body: options?.body ? JSON.parse(String(options.body)) : null,
    });
    if (url.pathname.endsWith("/exam_sessions") && !url.pathname.endsWith("/opaque-placeholder")) {
      return Response.json({
        exam_sessions: [{
          id: "opaque-placeholder",
          start_date_in_browser_time_zone: date,
          test_center: { city: { en: "Dhaka" } },
        }],
        pagination: { pages: 1 },
      });
    }
    if (url.pathname.endsWith("/opaque-placeholder")) return Response.json({ exam_session: {
      id: "9365",
      start_date_in_browser_time_zone: date,
      test_center: { city: { en: "Dhaka" } },
    } });
    if (url.pathname.endsWith("/countries/78")) return Response.json({
      country: { targeted: true, load_balancer: true },
    });
    if (url.pathname.endsWith("/temporary_seats")) return Response.json({
      temporary_seat: {
        exam_session_id: 9365,
        exam_session: {
          id: 9365,
          token: "opaque-placeholder",
          date,
          time: "01:00 PM",
          available_seats: 4,
          test_center: { id: 812, name: { en: centreName }, city: { en: "Dhaka" } },
        },
      },
    });
    if (url.pathname.endsWith("/9365")) return Response.json({ exam_session: {
      id: "9365",
      token: "opaque-placeholder",
      date,
      time: "01:00 PM",
      available_seats: 4,
      test_center: { id: 812, name: { en: centreName }, city: { en: "Dhaka" } },
    } });
    return Response.json({}, { status: 404 });
  }) as typeof fetch;
  try {
    const { candidates } = await Actions.adminCentreStoreStatus.handler(ctx, { token: adminToken });
    const accountRef = candidates[0]!.accountRef;
    const live = await Actions.adminSessionLoadSearch.handler(ctx, {
      token: adminToken,
      accountRef,
      occupationId: "admin-opaque-placeholder-test",
      city: "Dhaka",
      date,
    });

    const result = await Actions.adminSessionLoadVerify.handler(ctx, {
      token: adminToken,
      accountRef,
      selectionRef: live.sessions[0]!.selectionRef,
      manual: true,
    });
    expect(result).toMatchObject({ saved: true, seats: 4, temporaryHoldCreated: true });
    expect(requests.filter(request => request.path === "exam_sessions").length).toBeGreaterThanOrEqual(2);
    expect(requests.find(request => request.path === "temporary_seats")).toMatchObject({
      method: "POST",
      body: { exam_session_id: ["opaque-placeholder"] },
    });
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9365")).get())
      .toMatchObject({ date, time: "01:00 PM", testCenterName: centreName, availableSeats: 4 });
    expect(requests.some(request => request.path.includes("exam_reservations") || request.path === "payments")).toBe(false);
  } finally {
    globalThis.fetch = original;
    sqlite.close();
  }
});

test("Admin Session Load holds, reserves unpaid, reads checkout details, and stops before payment", async () => {
  const { ctx, db, sqlite } = fixture();
  db.insert(schema.occupations).values({
    paccId: "2351", name: "Test occupation", categoryId: 234,
  }).run();
  const original = globalThis.fetch;
  const requests: { path: string; method: string; body: Record<string, unknown> | null }[] = [];
  let detailReads = 0;
  globalThis.fetch = (async (address: RequestInfo | URL, options?: RequestInit) => {
    const url = new URL(String(address));
    const method = options?.method ?? "GET";
    const body = options?.body ? JSON.parse(String(options.body)) as Record<string, unknown> : null;
    requests.push({ path: url.pathname.split("/").at(-1)!, method, body });
    if (url.pathname.endsWith("/occupations/2351")) return Response.json({
      occupation: { category: {
        id: 234,
        exam_engine: "Prometric",
        exam_engine_codes: [
          { code: "ENGB", language_code: "en", english_name: "English", methodology: "in_person" },
        ],
      } },
    });
    if (url.pathname.endsWith("/exam_sessions") && method === "GET") return Response.json({
      exam_sessions: [{
        id: 9368,
        date,
        test_center: { city: { en: "Dhaka" } },
      }],
      pagination: { pages: 1 },
    });
    if (url.pathname.endsWith("/9368")) {
      detailReads++;
      return Response.json({ exam_session: detailReads === 1 ? {
        id: 9999,
        date,
        test_center: { city: { en: "Dhaka" } },
      } : {
        id: 9368,
        date,
        time: "01:00 PM",
        available_seats: 4,
        test_center: { id: 812, name: { en: centreName }, city: { en: "Dhaka" } },
      } });
    }
    if (url.pathname.endsWith("/countries/178")) return Response.json({
      country: { targeted: true, load_balancer: false },
    });
    if (url.pathname.endsWith("/temporary_seats")) return Response.json({
      temporary_seat: {
        exam_session_id: 9368,
        exam_session: {
          id: 9368,
          date,
          time: "01:00 PM",
          available_seats: 4,
          test_center: { id: 812, name: { en: centreName }, city: { en: "Dhaka" } },
        },
      },
    });
    if (url.pathname.endsWith("/exam_reservations") && method === "POST") return Response.json({
      reservation: {
        id: 5511,
        exam_session: {
          id: 9368,
          date,
          time: "01:00 PM",
          available_seats: 4,
          test_center: { id: 812, name: { en: centreName }, city: { en: "Dhaka" } },
        },
      },
    });
    if (url.pathname.endsWith("/payments") && method === "POST") return Response.json({
      id: 5544,
      response: { id: "checkout_qiwa_admin_session_load_123456789" },
    });
    if (url.pathname.endsWith("/5544")) return Response.json({
      reservation: {
        id: 5511,
        exam_session: {
          id: 9368,
          date,
          time: "01:00 PM",
          available_seats: 4,
          test_center: { id: 812, name: { en: centreName }, city: { en: "Dhaka" } },
        },
      },
    });
    return Response.json({}, { status: 404 });
  }) as typeof fetch;
  try {
    const { candidates } = await Actions.adminCentreStoreStatus.handler(ctx, { token: adminToken });
    const accountRef = candidates[0]!.accountRef;
    await Actions.adminSessionLoadSearch.handler(ctx, {
      token: adminToken,
      accountRef,
      occupationId: "2351",
      city: "Dhaka",
      date,
    });
    const checkoutSelectionRef = issueSelectionRef({
      kind: "admin-live",
      userId: 1,
      credentialId: 1,
      occupationId: "2351",
      categoryId: 234,
      city: "Dhaka",
      date,
      sessionId: "9368",
      countryId: 178,
    });
    const result = await Actions.adminSessionLoadVerify.handler(ctx, {
      token: adminToken,
      accountRef,
      selectionRef: checkoutSelectionRef,
      manual: true,
      languageCode: "ENGB",
      returnUrl: "https://takamal-production-846f3da2.up.railway.app/",
    });

    expect(result).toMatchObject({
      saved: true,
      temporaryHoldCreated: true,
      checkout: {
        bookingId: expect.any(Number),
        checkoutId: "checkout_qiwa_admin_session_load_123456789",
        session: "9368",
        date,
        time: "01:00 PM",
        centreName,
        city: "Dhaka",
        seats: 4,
      },
    });
    expect(requests.find(request => request.path === "temporary_seats")?.body)
      .toMatchObject({ exam_session_id: "9368", country_id: 178, category_id: 234 });
    expect(requests.find(request => request.path === "exam_reservations")?.body)
      .toMatchObject({
        exam_session_id: "9368",
        language_code: "ENGB",
        methodology: "in_person",
        occupation_id: 2351,
        site_id: "812",
        site_city: "Dhaka",
        hold_id: null,
        country_id: 178,
      });
    expect(requests.find(request => request.path === "payments" && request.method === "POST")?.body)
      .toMatchObject({ return_url: "https://takamal-production-846f3da2.up.railway.app/" });
    expect(requests.findIndex(request => request.path === "temporary_seats"))
      .toBeLessThan(requests.findIndex(request => request.path === "exam_reservations"));
    expect(requests.findIndex(request => request.path === "exam_reservations"))
      .toBeLessThan(requests.findIndex(request => request.path === "payments" && request.method === "POST"));
    expect(requests.some(request => /confirm|execute|capture/.test(request.path))).toBe(false);
    expect(db.select().from(schema.examBookings).where(eq(schema.examBookings.bookingId, "5511")).get())
      .toMatchObject({ paymentStatus: "pending", examLanguage: "ENGB", checkoutId: "checkout_qiwa_admin_session_load_123456789" });
    const retry = await Actions.adminSessionLoadVerify.handler(ctx, {
      token: adminToken,
      accountRef,
      selectionRef: checkoutSelectionRef,
      manual: true,
      languageCode: "ENGB",
      returnUrl: "https://takamal-production-846f3da2.up.railway.app/",
    });
    expect(retry.checkout?.reused).toBe(true);
    expect(requests.filter(request => request.path === "exam_reservations" && request.method === "POST")).toHaveLength(1);
    expect(requests.filter(request => request.path === "payments" && request.method === "POST")).toHaveLength(1);
  } finally {
    globalThis.fetch = original;
    sqlite.close();
  }
});

test("Qiwa hold without exact assigned details is reported and not saved", async () => {
  const { ctx, db, sqlite } = fixture();
  db.insert(schema.occupations).values({ paccId: "admin-incomplete-hold-test", name: "Test occupation", categoryId: 234 }).run();
  const original = globalThis.fetch;
  const requests: { path: string; method: string }[] = [];
  globalThis.fetch = (async (address: RequestInfo | URL, options?: RequestInit) => {
    const url = new URL(String(address));
    requests.push({ path: url.pathname.split("/").at(-1)!, method: options?.method ?? "GET" });
    if (url.pathname.endsWith("/exam_sessions")) return Response.json({
      exam_sessions: [{ id: 9351, date }],
      pagination: { pages: 1 },
    });
    if (url.pathname.endsWith("/9351")) return Response.json({ exam_session: {
      id: 9351, date, status: "available",
    } });
    if (url.pathname.endsWith("/countries/78")) return Response.json({
      country: { targeted: true, load_balancer: true },
    });
    if (url.pathname.endsWith("/temporary_seats")) return Response.json({
      temporary_seat: { exam_session_id: 9362 },
    });
    if (url.pathname.endsWith("/9362")) return Response.json({}, { status: 404 });
    return Response.json({}, { status: 404 });
  }) as typeof fetch;
  try {
    const { candidates } = await Actions.adminCentreStoreStatus.handler(ctx, { token: adminToken });
    const live = await Actions.adminSessionLoadSearch.handler(ctx, {
      token: adminToken,
      accountRef: candidates[0]!.accountRef,
      occupationId: "admin-incomplete-hold-test",
      city: "Dhaka",
      date,
    });
    const result = await Actions.adminSessionLoadVerify.handler(ctx, {
      token: adminToken,
      accountRef: candidates[0]!.accountRef,
      selectionRef: live.sessions[0]!.selectionRef,
      manual: true,
    });

    expect(result.saved).toBe(false);
    expect(result.temporaryHoldCreated).toBe(true);
    expect(result.note).toContain("assigned centre city could not be confirmed");
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9362")).get()).toBeUndefined();
    expect(requests.filter(request => request.path === "temporary_seats")).toHaveLength(1);
    expect(requests.find(request => request.path === "temporary_seats")?.method).toBe("POST");
  } finally {
    globalThis.fetch = original;
    sqlite.close();
  }
});

test("numeric listed identity can anchor read-only detail fields when detail omits its ID", async () => {
  const { ctx, db, sqlite } = fixture();
  db.insert(schema.occupations).values({ paccId: "admin-detail-id-test", name: "Test occupation", categoryId: 234 }).run();
  const original = globalThis.fetch;
  const requests: { path: string; method: string }[] = [];
  globalThis.fetch = (async (address: RequestInfo | URL, options?: RequestInit) => {
    const url = new URL(String(address));
    requests.push({ path: url.pathname.split("/").at(-1)!, method: options?.method ?? "GET" });
    if (url.pathname.endsWith("/exam_sessions")) return Response.json({
      exam_sessions: [
        { id: 9321, date, test_center_id: 812, available_seats: 5 },
        { id: 9322, date, test_center_id: 812, available_seats: 5 },
      ],
      pagination: { pages: 1 },
    });
    if (url.pathname.endsWith("/9321")) return Response.json({ exam_session: {
      date, time: "13:00", test_center_id: 812, available_seats: 5,
    } });
    if (url.pathname.endsWith("/9322")) return Response.json({ exam_session: {
      id: 9999, date, time: "13:00", test_center_id: 812, available_seats: 5,
    } });
    if (url.pathname.endsWith("/test_centers")) return Response.json({
      test_centers: [{ id: 812, name: { en: centreName }, city: "Dhaka" }],
      pagination: { pages: 1 },
    });
    return Response.json({}, { status: 404 });
  }) as typeof fetch;
  try {
    const { candidates } = await Actions.adminCentreStoreStatus.handler(ctx, { token: adminToken });
    const live = await Actions.adminSessionLoadSearch.handler(ctx, {
      token: adminToken, accountRef: candidates[0]!.accountRef,
      occupationId: "admin-detail-id-test", city: "Dhaka", date,
    });
    const result = await Actions.adminSessionLoadVerify.handler(ctx, {
      token: adminToken, accountRef: candidates[0]!.accountRef,
      selectionRef: live.sessions[0]!.selectionRef, manual: true,
    });
    expect(result).toMatchObject({ saved: true, seats: 5 });
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9321")).get())
      .toMatchObject({ testCenterName: centreName, time: "01:00 PM", availableSeats: 5 });
    const mismatch = await Actions.adminSessionLoadVerify.handler(ctx, {
      token: adminToken, accountRef: candidates[0]!.accountRef,
      selectionRef: live.sessions[1]!.selectionRef, manual: true,
    });
    expect(mismatch).toMatchObject({ saved: false, seats: null });
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9322")).get()).toBeUndefined();
    expect(requests.slice(0, 4).map(request => request.path))
      .toEqual(["exam_sessions", "9321", "test_centers", "9322"]);
    expect(requests.slice(4).map(request => request.path))
      .toEqual(expect.arrayContaining(["exam_sessions", "test_centers"]));
    expect(requests.filter(request => request.path === "temporary_seats")
      .every(request => request.method === "POST")).toBe(true);
    expect(requests.some(request => request.path.includes("exam_reservations") || request.path === "payments")).toBe(false);
  } finally {
    globalThis.fetch = original;
    sqlite.close();
  }
});

test("an imported slot becomes an official saved session only after one exact match", async () => {
  const { ctx, db, sqlite } = fixture();
  const original = globalThis.fetch;
  const matching = { ...session, id: "opaque-listed-id", exam_session_id: 9310, available_seats: null };
  let matches = [matching, { ...matching, id: 9311, exam_session_id: 9311 }];
  const upstream = mock(async (_url: RequestInfo | URL, _options?: RequestInit) =>
    Response.json({ exam_sessions: matches, pagination: { pages: 1 } }));
  globalThis.fetch = upstream as unknown as typeof fetch;
  try {
    const data = await Actions.adminCentreStoreStatus.handler(ctx, { token: adminToken });
    const imported = data.loadedSessions.find((item) => item.imported)!;
    const request = { token: adminToken, manual: true as const, selectionRef: imported.selectionRef, accountRef: data.candidates[0]!.accountRef };
    expect(await Actions.adminSessionLoadVerify.handler(ctx, request)).toMatchObject({ saved: false, seats: null });
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "import:khulna")).get()).toBeDefined();

    matches = [matching, { ...matching, id: 9311, exam_session_id: 9311, time: "06:00" }];
    expect(await Actions.adminSessionLoadVerify.handler(ctx, request)).toMatchObject({ saved: true, seats: null });
    expect(upstream).toHaveBeenCalledTimes(2);
    const url = new URL(String(upstream.mock.calls[0]![0]));
    expect(url.pathname).toEndWith("/individual_labor_space/exam_sessions");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ category_id: "234", city: "Khulna", exam_date: date });
    expect(url.href).not.toContain("import:");
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "import:khulna")).get()).toBeUndefined();
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9310")).get())
      .toMatchObject({ source: "admin_centre_store", testCenterName: centreName, availableSeats: 27, searchCity: "Khulna" });
    const reloaded = await Actions.adminCentreStoreStatus.handler(ctx, { token: adminToken });
    const matchingRows = reloaded.loadedSessions.filter(item => item.searchCity === "Khulna");
    expect(matchingRows).toHaveLength(1);
    expect(matchingRows[0]).toMatchObject({ imported: false, savedSeats: 27, centreName });
  } finally {
    globalThis.fetch = original;
    sqlite.close();
  }
});

test("admin collection resolves incomplete and ID-conflicted Qiwa slots before saving", async () => {
  const { ctx, sqlite, db } = fixture();
  const original = globalThis.fetch;
  const methods: string[] = [];
  let temporaryHoldCalls = 0;
  let bookingOrPaymentCalls = 0;
  db.insert(schema.qiwaCredentials).values({
    id: 5, userId: 1, name: "Second", email: "second@example.invalid",
    passwordEnc: "fixture", token: "test-second-admin-qiwa",
  }).run();
  const used: (string | null)[] = [];
  let directoryReads = 0;
  let id = 9500;
  globalThis.fetch = (async (url: RequestInfo | URL, options?: RequestInit) => {
    methods.push(options?.method ?? "GET");
    const request = new URL(String(url));
    if (/exam_reservations|\/payments/.test(request.pathname)) bookingOrPaymentCalls++;
    if (request.pathname.endsWith("/exam_sessions") && request.searchParams.get("page") === "1") {
      used.push(new Headers(options?.headers).get("Authorization"));
    }
    if (request.pathname.endsWith("/visitor_space/test_centers")) {
      directoryReads++;
      const page = Number(request.searchParams.get("page"));
      return Response.json({ data: { pagination: { current_page: page, total_pages: 2 },
        test_centers: page === 1 ? [
          { id: 722, name: "Conflict A", city: "Dhaka" },
          { id: 723, name: "Other City", city: { en: "Khulna" } },
        ] : [
          { id: 721, name: { en: "Dhaka Skills Centre" }, city: { name: "Dhaka City" }, address: "Road 7" },
          { id: 722, name: "Conflict B", city: "Dhaka" },
        ],
      } });
    }
    if (request.pathname.endsWith("/countries/78")) {
      return Response.json({ country: { targeted: true, load_balancer: true } });
    }
    if (request.pathname.endsWith("/temporary_seats")) {
      temporaryHoldCalls++;
      const body = JSON.parse(String(options?.body));
      const placeholderId = body.exam_session_id[0] === "placeholder";
      const submittedId = String(body.exam_session_id[0]);
      const assignedId = placeholderId ? 9361 : submittedId === "9602" ? 9362 : 9707;
      return Response.json({ temporary_seat: {
        exam_session_id: assignedId,
        exam_session: {
          id: assignedId, date, time: placeholderId ? "04:00" : "02:00 PM", available_seats: 4,
          test_center: {
            id: placeholderId ? 812 : 721,
            name: { en: placeholderId ? centreName : "Dhaka Skills Centre" },
            city: { en: "Dhaka" },
          },
        },
      } });
    }
    if (request.pathname.endsWith("/exam_sessions/placeholder")) {
      return Response.json({}, { status: 404 });
    }
    const detail = request.pathname.match(/exam_sessions\/(97[0-9]{2})$/);
    if (detail) {
      const slotId = Number(detail[1]);
      if (slotId === 9705) return Response.json({ exam_session: {
        date, time: "11:00", available_seats: 8, test_center_id: 721,
      } });
      if (slotId === 9706) return Response.json({ exam_session: {
        id: 9998, date, time: "11:00", test_center_id: 799,
      } });
      if (slotId === 9707) return Response.json({}, { status: 404 });
      return Response.json({ exam_session: { id: slotId, date, time: "11:00", available_seats: 7,
        test_center_id: slotId === 9704 ? 721 : slotId - 8980 } });
    }
    if (request.pathname.endsWith("/exam_sessions/9603")) {
      return Response.json({ data: { exam_session: {
        id: 9603, date, time: "12:00", available_seats: 0,
        test_center: { id: 888, name: { en: "Dhaka Skills Centre" }, city: { name: "Dhaka City" }, address: "Road 8" },
      } } });
    }
    if (String(url).includes("/exam_sessions/9601?")) {
      return Response.json({ exam_session: { ...session, id: 9601, time: "09:00", available_seats: 12 } });
    }
    if (String(url).includes("/exam_sessions/9602?")) {
      return Response.json({ exam_session: { ...session, id: 9999 } });
    }
    if (/\/exam_sessions\/(?:980[12]|970[67]|9361)$/.test(request.pathname)) {
      return Response.json({}, { status: 404 });
    }
    return Response.json(String(url).includes("available_dates")
      ? { available_dates: [{ start_date: date, city: "Dhaka" }] }
      : { exam_sessions: new URL(String(url)).searchParams.get("page") === "1" ? [
        { id: ++id, start_at_in_tc_time_zone: date + "T08:00:00+06:00", test_center: { name: centreName }, available_seats: 11 },
        { id: 9601, date, time: "09:00" },
        { id: 9602, date },
        { id: 9701, date, time: "11:00" },
        { id: 9702, date, time: "11:00" },
        { id: 9703, date, time: "11:00" },
        { id: 9704, date, time: "11:00", test_center_id: 799 },
        { id: 9705, date, test_center_id: 721, available_seats: 8 },
        { id: 9706, date, test_center_id: 721 },
        { id: 9603, date },
        { id: 9801, date, time: "13:00", test_center_id: 721, available_seats: 5 },
        { id: 9802, date, time: "13:00", test_center_id: 999, available_seats: 5 },
        { ...session, id: "placeholder" },
        { id: "placeholder-nested", data: { exam_session: {
          id: 9901, date, time: "15:00", available_seats: 3,
          test_center: { id: 721, name: "Dhaka Skills Centre", city: "Dhaka City" },
        } } },
      ] : [] });
  }) as typeof fetch;
  try {
    const action = Actions.adminSessionCollection.handler;
    await expect(action(ctx, { token: "test-agent-session", command: "status" })).rejects.toThrow("Admin access required");
    const load = () => Actions.adminCentreStoreStatus.handler(ctx, { token: adminToken });
    const save = (accountRefs: string[]) => Actions.adminSaveCollectionAccounts.handler(ctx, { token: adminToken, accountRefs });
    const refs = (await load()).candidates.map(a => a.accountRef);
    expect(refs).toHaveLength(2);
    expect(await save([...refs, refs[0]!])).toEqual({ count: 2 });
    for (const credentialId of [2, 3, 4]) {
      const invalid = issueSelectionRef({ kind: "admin-qiwa", userId: 1, credentialId });
      await expect(save([invalid])).rejects.toThrow("active Admin Qiwa");
    }
    expect((await load()).candidates.map(a => a.selected)).toEqual([true, true]);
    const run = (command: Parameters<typeof action>[1]["command"]) => action(ctx, { token: adminToken, command });
    async function idle() {
      for (let i = 0; i < 100; i++) {
        const status = await run("status");
        if (!status.active) return status;
        await Bun.sleep(5);
      }
      throw new Error("Collection did not stop");
    }
    await run("once");
    const prepared = await idle();
    expect(prepared.remaining).toBeGreaterThan(0);
    expect(prepared).toMatchObject({ processed: 1, saved: 10, missing: 4, missingCombos: 1, temporaryHolds: 3, preparing: false });
    expect(prepared.note).toContain("Saved 10 slot(s)");
    expect(prepared.note).toContain("Missing 4");
    expect(prepared.note).toContain("Temporary Qiwa seat holds this run: 3");
    expect(prepared.note).toContain("No booking or payment was submitted");
    expect(prepared.note).toContain("centre 4");
    expect(temporaryHoldCalls).toBeGreaterThanOrEqual(2);
    expect(bookingOrPaymentCalls).toBe(0);
    expect(prepared.lastRunAt).toBeGreaterThan(0);
    expect(new AdminCollection(db, 1).status()).toMatchObject({
      processed: 1, saved: 10, missing: 4, missingCombos: 1, lastRunAt: prepared.lastRunAt,
    });
    expect(directoryReads).toBe(2);
    const sameName = db.select().from(schema.testCenters).where(eq(schema.testCenters.name, "Dhaka Skills Centre")).all();
    expect(sameName.map(c => c.centerId).sort()).toEqual(["721", "888"]);
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9701")).get())
      .toMatchObject({ testCenterName: "Dhaka Skills Centre", availableSeats: 7, date, source: "admin_centre_store" });
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9705")).get())
      .toMatchObject({ testCenterName: "Dhaka Skills Centre", availableSeats: 8, date, source: "admin_centre_store" });
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9801")).get())
      .toMatchObject({ testCenterName: "Dhaka Skills Centre", availableSeats: 5, date, source: "admin_centre_store" });
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9901")).get())
      .toMatchObject({ token: "placeholder-nested", testCenterName: "Dhaka Skills Centre", availableSeats: 3, date, time: "03:00 PM", source: "admin_centre_store" });
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9707")).get())
      .toMatchObject({ testCenterName: "Dhaka Skills Centre", availableSeats: 4, date, time: "02:00 PM", source: "admin_centre_store" });
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9362")).get())
      .toMatchObject({ testCenterName: "Dhaka Skills Centre", availableSeats: 4, date, time: "02:00 PM", source: "admin_centre_store" });
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9361")).get())
      .toMatchObject({ token: "placeholder", testCenterName: centreName, availableSeats: 4, date, time: "04:00 AM", source: "admin_centre_store" });
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9802")).get()).toBeUndefined();
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9501")).get()?.source).toBe("admin_centre_store");
    const view = await Actions.adminCentreStoreStatus.handler(ctx, { token: adminToken });
    expect(view.loadedSessions.map(row => row.savedSeats)).toEqual(expect.arrayContaining([11, 12]));
    const resolved = view.loadedSessions.filter(row => row.centreName === "Dhaka Skills Centre");
    expect(resolved.map(row => row.savedSeats)).toEqual(expect.arrayContaining([8, 0, 5, 4, 3]));
    expect(db.select().from(schema.examSessions).all()).toHaveLength(13);
    expect(new Set(used)).toEqual(new Set(["Bearer test-admin-qiwa"]));
    await run("once");
    expect((await idle()).remaining).toBe(prepared.remaining - 1);
    expect(new Set(used)).toEqual(new Set(["Bearer test-admin-qiwa", "Bearer test-second-admin-qiwa"]));
    await run("start");
    await run("pause");
    expect((await idle()).note).toBe("Paused.");
    await run("small");
    expect((await idle()).remaining).toBe(prepared.remaining + 1);
    await run("all");
    expect((await idle()).remaining).toBeGreaterThanOrEqual(prepared.remaining);
    expect(await save([])).toEqual({ count: 0 });
    expect((await load()).candidates.every(a => !a.selected)).toBe(true);
    await expect(run("once")).rejects.toThrow("active Admin Qiwa");
    expect(temporaryHoldCalls).toBeGreaterThanOrEqual(3);
    expect(new Set(methods)).toEqual(new Set(["GET", "POST"]));
  } finally {
    globalThis.fetch = original;
    sqlite.close();
  }
});

test("admin queue survives reload, isolates owners and retries the same failed combo", async () => {
  const { db, sqlite } = fixture();
  async function idle(job: AdminCollection) {
    for (let i = 0; i < 50 && job.status().active; i++) await Bun.sleep(2);
    expect(job.status().active).toBe(false);
    return job.status();
  }
  try {
    const combo = { occupationId: "2061", occupationName: "Worker", categoryId: 159,
      city: "Dhaka", date, phase: 1 as const, priority: 1 };
    const first = new AdminCollection(db, 1);
    first.prepare((async function* () { yield [combo, { ...combo, city: "Khulna" }]; })());
    await idle(first);
    first.run(true, async () => 2);
    expect(await idle(first)).toMatchObject({ processed: 1, remaining: 1, saved: 2 });
    expect(new AdminCollection(db, 2).status().remaining).toBe(0);
    const resumed = new AdminCollection(db, 1);
    expect(resumed.status().next).toContain("Khulna");
    resumed.prepare((async function* () { yield []; })());
    expect((await idle(resumed)).remaining).toBe(1);
    resumed.run(true, async () => { throw new Error("unavailable"); });
    expect(await idle(resumed)).toMatchObject({ failed: true, remaining: 1 });
    const retry = new AdminCollection(db, 1);
    expect(retry.status().failed).toBe(true);
    const collect = mock(async () => 0);
    retry.run(false, collect);
    expect(await idle(retry)).toMatchObject({ processed: 2, empty: 1, saved: 2, failed: false, remaining: 0 });
    expect(collect).toHaveBeenCalledWith({ ...combo, city: "Khulna" }, expect.any(Function));
    const fresh = mock(async () => ({ saved: 3, missing: 1 }));
    retry.run(false, fresh, (async function* () { yield [combo]; })());
    expect((await idle(retry))).toMatchObject({
      processed: 1, remaining: 0, empty: 0, saved: 3, missing: 1, missingCombos: 1,
    });
    expect(fresh).toHaveBeenCalledTimes(1);
  } finally {
    sqlite.close();
  }
});

test("admin collection explains why listed sessions were not saved", async () => {
  const { db, sqlite } = fixture();
  try {
    const collection = new AdminCollection(db, 1);
    const combo = { occupationId: "2061", occupationName: "Worker", categoryId: 159,
      city: "Dhaka", date, phase: 1 as const, priority: 1 };
    async function* groups() { yield [combo]; }
    async function idle() {
      for (let i = 0; i < 50 && collection.status().active; i++) await Bun.sleep(2);
      expect(collection.status().active).toBe(false);
      return collection.status();
    }
    collection.prepare(groups());
    await idle();
    collection.run(true, async () => ({ saved: 0, missing: 5, skipped: { identity: 1, centre: 4 } }));
    expect(await idle()).toMatchObject({
      saved: 0, missing: 5, note: "No slots saved. 5 missing: identity 1, centre 4.",
    });
  } finally {
    sqlite.close();
  }
});

test("a late seat check cannot overwrite a newer saved count", async () => {
  const { ctx, db, sqlite } = fixture();
  const original = globalThis.fetch;
  globalThis.fetch = (async () => {
    db.update(schema.examSessions).set({ availableSeats: 14, seatsUpdatedAt: Date.now() })
      .where(eq(schema.examSessions.session, "9001")).run();
    return Response.json({ exam_session: session });
  }) as typeof fetch;
  try {
    const data = await Actions.adminCentreStoreStatus.handler(ctx, { token: adminToken });
    const row = data.loadedSessions.find(item => item.searchCity === "Dhaka" && item.time === "04:00")!;
    await expect(Actions.adminSessionLoadVerify.handler(ctx, {
      token: adminToken, manual: true, selectionRef: row.selectionRef, accountRef: data.candidates[0]!.accountRef,
    })).rejects.toThrow("changed during verification");
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9001")).get()?.availableSeats).toBe(14);
  } finally {
    globalThis.fetch = original;
    sqlite.close();
  }
});


test("reloading saved slots shows new rows and fresh counts while keeping active selection refs", async () => {
  const { ctx, db, sqlite } = fixture();
  const original = globalThis.fetch;
  const upstream = mock(async () => new Response(null, { status: 500 }));
  globalThis.fetch = upstream as unknown as typeof fetch;
  try {
    const initial = await Actions.adminCentreStoreStatus.handler(ctx, { token: adminToken });
    const first = initial.loadedSessions.find((row) => !row.imported && row.time === "04:00")!;
    const saved = new Date();
    db.update(schema.examSessions)
      .set({ availableSeats: 9, seatsUpdatedAt: saved.getTime(), updatedAt: saved })
      .where(eq(schema.examSessions.session, "9001")).run();
    db.insert(schema.examSessions).values({
      session: "9345", source: "admin_centre_store", testCenterName: "New Qiwa centre",
      city: "Dhaka", searchCity: "Dhaka", date, time: "09:00",
      availableSeats: null, seatsUpdatedAt: null, updatedAt: saved,
    }).run();
    const next = await Actions.adminCentreStoreStatus.handler(ctx, { token: adminToken });
    expect(next.candidates[0]?.accountRef).toBe(initial.candidates[0]?.accountRef);
    expect(next.loadedSessions.find((row) => row.selectionRef === first.selectionRef))
      .toMatchObject({ savedSeats: 9, savedSeatsAt: saved.getTime(), savedAt: saved.getTime() });
    expect(next.loadedSessions.find((row) => row.centreName === "New Qiwa centre"))
      .toMatchObject({ savedSeats: null, savedAt: saved.getTime() });
    await expect(Actions.adminCentreStoreStatus.handler(ctx, { token: "test-agent-session" }))
      .rejects.toThrow("Admin access required");
    expect(upstream).toHaveBeenCalledTimes(0);
  } finally {
    globalThis.fetch = original;
    sqlite.close();
  }
});

test("database restore rehydrates timestamp columns from JSON backup strings", async () => {
  const { ctx, db, sqlite } = fixture();
  try {
    const backup = await Actions.adminDatabaseBackup.handler(ctx, { token: adminToken });
    const json = JSON.stringify({ kind: backup.kind, version: backup.version, tables: backup.tables });
    const serializedTables = JSON.parse(json).tables as {
      users: { id: number; createdAt: string }[];
      qiwaCredentials: { id: number; tokenExpiresAt: string | null }[];
    };
    const expectedUserDate = serializedTables.users.find(row => row.id === 1)!.createdAt;
    const expectedTokenDate = serializedTables.qiwaCredentials.find(row => row.id === 4)!.tokenExpiresAt;

    db.update(schema.users).set({ name: "Changed after backup" }).where(eq(schema.users.id, 1)).run();
    const result = await Actions.adminDatabaseRestore.handler(ctx, { token: adminToken, json });

    expect(result.rows).toBeGreaterThan(0);
    const restoredUser = db.select().from(schema.users).where(eq(schema.users.id, 1)).get()!;
    const restoredCredential = db.select().from(schema.qiwaCredentials).where(eq(schema.qiwaCredentials.id, 4)).get()!;
    expect(restoredUser.name).toBe("admin");
    expect(restoredUser.createdAt).toBeInstanceOf(Date);
    expect(restoredUser.createdAt.toISOString()).toBe(expectedUserDate);
    expect(restoredCredential.tokenExpiresAt).toBeInstanceOf(Date);
    expect(restoredCredential.tokenExpiresAt!.toISOString()).toBe(expectedTokenDate);
  } finally {
    sqlite.close();
  }
});

test("database restore accepts legacy date wrappers and millisecond timestamp strings", async () => {
  const { ctx, db, sqlite } = fixture();
  const wrappedDate = "2026-02-03T04:05:06.000Z";
  const epochMilliseconds = Date.parse("2026-04-05T06:07:08.000Z");
  try {
    await Actions.adminDatabaseRestore.handler(ctx, {
      token: adminToken,
      json: JSON.stringify({ kind: "veo-database-backup", version: 1, tables: {
        activityLogs: [
          { userId: 1, action: "wrapped-date", detail: "", createdAt: { $date: wrappedDate } },
          { userId: 1, action: "epoch-string", detail: "", createdAt: String(epochMilliseconds) },
          { userId: 1, action: "missing-date", detail: "", createdAt: {} },
        ],
      } }),
    });
    const rows = db.select().from(schema.activityLogs).orderBy(schema.activityLogs.id).all();
    expect(rows.map(row => row.action)).toEqual(["wrapped-date", "epoch-string", "missing-date"]);
    expect(rows[0]!.createdAt.toISOString()).toBe(wrappedDate);
    expect(rows[1]!.createdAt.getTime()).toBe(epochMilliseconds);
    expect(rows[2]!.createdAt.getTime()).toBeGreaterThanOrEqual(Date.now() - 5_000);
    expect(rows[2]!.createdAt.getTime()).toBeLessThanOrEqual(Date.now());
  } finally {
    sqlite.close();
  }
});

test("booking lists saved rows offline and checks only the clicked slot with the selected credential", async () => {
  const { ctx, db, sqlite } = fixture();
  const original = globalThis.fetch;
  const upstream = mock(async (_url: RequestInfo | URL, _options?: RequestInit) =>
    Response.json({ exam_session: session }));
  globalThis.fetch = upstream as unknown as typeof fetch;
  try {
    const args = { token: "test-agent-session", credentialId: 2, occupationId: "2351",
      categoryId: 234, city: "Dhaka", date, languageCode: "bn" };
    const action = Actions.paccoBookingResolveSessions;
    expect(action.request.safeParse({ ...args, forceScanAll: true }).success).toBe(false);
    const list = await Actions.loadedExamSessions.handler(ctx, args);
    expect(list.sessions).toHaveLength(2);
    const loadedRef = list.sessions.find(row => row.time === "04:00")!.selectionRef;
    await expect(action.handler(ctx, { ...args, loadedRef, city: "Khulna" })).rejects.toThrow();
    expect(upstream).toHaveBeenCalledTimes(0);
    const result = await action.handler(ctx, { ...args, loadedRef });
    expect(result.sessions).toHaveLength(1);
    expect(result.sessions[0]).toMatchObject({ time: "04:00", testCenterName: centreName, availableSeats: 0 });
    expect(upstream).toHaveBeenCalledTimes(1);
    const [url, options] = upstream.mock.calls[0]!;
    expect(new URL(String(url)).pathname).toEndWith("/exam_sessions/9001");
    expect(options?.method).toBe("GET");
    expect(new Headers(options?.headers).get("Authorization")).toBe("Bearer " + accountTokens.agent);
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9002")).get()?.availableSeats).toBe(27);
  } finally {
    globalThis.fetch = original;
    sqlite.close();
  }
});

test("Agent live verify fills a missing detail centre from the exact dated Qiwa row", async () => {
  const { ctx, db, sqlite } = fixture();
  const original = globalThis.fetch;
  const requests: { path: string; method: string }[] = [];
  globalThis.fetch = (async (address: RequestInfo | URL, options?: RequestInit) => {
    const url = new URL(String(address));
    requests.push({ path: url.pathname.split("/").at(-1)!, method: options?.method ?? "GET" });
    if (url.pathname.endsWith("/9001")) return Response.json({ exam_session: {
      id: 9001, date, time: "04:00", available_seats: 0,
    } });
    if (url.pathname.endsWith("/exam_sessions")) return Response.json({
      exam_sessions: [{ id: 9001, date, time: "04:00", test_center_id: 812 }],
      pagination: { pages: 1 },
    });
    if (url.pathname.endsWith("/test_centers")) return Response.json({
      test_centers: [{ id: 812, name: { en: centreName }, city: "Dhaka" }],
      pagination: { pages: 1 },
    });
    return Response.json({}, { status: 404 });
  }) as typeof fetch;
  try {
    const args = { token: "test-agent-session", credentialId: 2, occupationId: "2351",
      categoryId: 234, city: "Dhaka", date, languageCode: "bn" };
    const listed = await Actions.loadedExamSessions.handler(ctx, args);
    const loadedRef = listed.sessions.find(row => row.time === "04:00")!.selectionRef;
    const result = await Actions.paccoBookingResolveSessions.handler(ctx, { ...args, loadedRef });
    expect(result).toMatchObject({ resolvedCount: 1, unresolvedCount: 0 });
    expect(result.sessions[0]).toMatchObject({ testCenterName: centreName, time: "04:00" });
    expect(requests).toEqual([
      { path: "9001", method: "GET" },
      { path: "exam_sessions", method: "GET" },
      { path: "test_centers", method: "GET" },
    ]);
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9001")).get()?.testCenterName)
      .toBe(centreName);
  } finally {
    globalThis.fetch = original;
    sqlite.close();
  }
});

test("Agent live verify creates one temporary hold for a Qiwa placeholder", async () => {
  const { ctx, db, sqlite } = fixture();
  const original = globalThis.fetch;
  const requests: { path: string; method: string; body: unknown; search: string }[] = [];
  globalThis.fetch = (async (address: RequestInfo | URL, options?: RequestInit) => {
    const url = new URL(String(address));
    requests.push({
      path: url.pathname.split("/").at(-1)!,
      method: options?.method ?? "GET",
      body: options?.body ? JSON.parse(String(options.body)) : null,
      search: url.search,
    });
    if (url.pathname.endsWith("/9001")) return Response.json({ exam_session: {
      id: 9001,
      date,
      time_zone_name: "Asia/Dhaka",
      test_center: { city: { en: "Dhaka" }, country: { en: "Bangladesh" } },
    } });
    if (url.pathname.endsWith("/exam_sessions")) return Response.json({
      exam_sessions: [{
        id: 9001,
        date,
        test_center: { city: { en: "Dhaka" }, country: { en: "Bangladesh" } },
      }],
      pagination: { pages: 1 },
    });
    if (url.pathname.endsWith("/temporary_seats")) return Response.json({
      temporary_seat: {
        exam_session_id: 9361,
        exam_session: {
          id: 9361,
          date,
          time: "04:00",
          available_seats: 3,
          test_center: { id: 812, name: { en: centreName } },
        },
      },
    });
    if (url.pathname.endsWith("/countries/91")) return Response.json({
      country: { targeted: true, load_balancer: true },
    });
    if (url.pathname.endsWith("/visitor_space/test_centers")) return Response.json({
      test_centers: [{ id: 812, name: { en: centreName }, city: "Dhaka" }],
      pagination: { pages: 1 },
    });
    if (url.pathname.endsWith("/9361")) return Response.json({}, { status: 404 });
    return Response.json({}, { status: 404 });
  }) as typeof fetch;
  try {
    const args = {
      token: "test-agent-session", credentialId: 2, occupationId: "2351",
      categoryId: 234, city: "Dhaka", date, languageCode: "bn", countryId: 91,
    };
    const listed = await Actions.loadedExamSessions.handler(ctx, args);
    const loadedRef = listed.sessions.find(row => row.time === "04:00")!.selectionRef;
    const result = await Actions.paccoBookingResolveSessions.handler(ctx, { ...args, loadedRef });

    expect(result).toMatchObject({
      resolvedCount: 1,
      unresolvedCount: 0,
      temporaryHoldCreated: true,
    });
    expect(result.temporaryHoldCreated).toBe(true);
    expect(result.sessions[0]).toMatchObject({
      time: "04:00",
      testCenterName: centreName,
      availableSeats: 3,
    });
    expect(requests.find(request => request.path === "temporary_seats")).toMatchObject({
      method: "POST",
      body: { exam_session_id: ["9001"], category_id: 234, country_id: 91, methodology: "in_person" },
    });
    expect(requests.find(request => request.path === "test_centers")?.search).toContain("country_id=91");
    expect(requests.filter(request => request.path === "temporary_seats")).toHaveLength(1);
    expect(requests.some(request => request.path.includes("exam_reservations") || request.path === "payments")).toBe(false);
    expect(db.select().from(schema.examSessions).where(eq(schema.examSessions.session, "9001")).get()?.testCenterName)
      .toBe(centreName);
  } finally {
    globalThis.fetch = original;
    sqlite.close();
  }
});
