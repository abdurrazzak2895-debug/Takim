import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  deleteT2hubPassenger,
  loginFailureCanFallThrough,
  loginFailureMustStop,
  parseT2hubConnectedUntilMs,
  parseT2hubPassenger,
  parseT2hubPassengers,
  qiwaRecaptchaRequired,
  qiwaResponseOk,
  t2hubOtpSentSignal,
  t2hubOtpAcceptedSignal,
  t2hubOtpNegative,
  t2hubOtpPayloadRetry,
  t2hubErrorCode,
  t2hubErrorPassengerId,
  t2hubPassengerDeleteFailureMessage,
  t2hubPassengerUpdateAllowed,
} from "../src/svp-login";
import { normalizeExternalApiBase } from "../src/agent-api";
import {
  normalizeT2hubId,
  parseT2hubAvailableDatePairs,
  parseT2hubCategories,
  selectT2hubCategory,
  selectT2hubOccupation,
  t2hubCentreFailureMessage,
  parseT2hubCentreRows,
  parseT2hubCities,
  parseT2hubDates,
  resolveT2hubCities,
  t2hubAvailableDatesPaths,
  t2hubSearchId,
} from "../src/t2hub-centre";

import { sanitizeBrowserError } from "../src/browser-response";
const actions = readFileSync(new URL("../src/actions.ts", import.meta.url), "utf8");
const app = readFileSync(new URL("../../client/src/App.tsx", import.meta.url), "utf8");
const routes = readFileSync(new URL("../src/agent-api-routes.ts", import.meta.url), "utf8");
const subAgent = readFileSync(new URL("../src/sub-agent.ts", import.meta.url), "utf8");
const migration = readFileSync(
  new URL("../../drizzle/0033_svp_login_upstream.sql", import.meta.url),
  "utf8",
);
const defaultUpstreamMigration = readFileSync(
  new URL("../../drizzle/0034_t2hub_default_upstream.sql", import.meta.url),
  "utf8",
);
const connectedUntilMigration = readFileSync(
  new URL("../../drizzle/0035_candidate_connected_until.sql", import.meta.url),
  "utf8",
);

describe("SVP login parser", () => {
  test("captcha false/skip/passed is not a demand; explicit demand is", () => {
    expect(qiwaRecaptchaRequired({ recaptcha_required: false })).toBe(false);
    expect(qiwaRecaptchaRequired({ skip_recaptcha_step: true })).toBe(false);
    expect(qiwaRecaptchaRequired({ recaptcha: "passed" })).toBe(false);
    expect(qiwaRecaptchaRequired({ recaptcha_required: true })).toBe(true);
    expect(
      qiwaRecaptchaRequired({ error: "Please complete the reCAPTCHA" }),
    ).toBe(true);
  });

  test("2xx body error/captcha is not success", () => {
    expect(qiwaResponseOk({ status: 200, data: { otp_sent: true } })).toBe(true);
    expect(
      qiwaResponseOk({ status: 200, data: { error: "Invalid code" } }),
    ).toBe(false);
    expect(
      qiwaResponseOk({
        status: 200,
        data: { recaptcha_required: true },
      }),
    ).toBe(false);
    expect(qiwaResponseOk({ status: 401, data: {} })).toBe(false);
  });

  test("OTP proof is only login.status connected after poll", () => {
    expect(t2hubOtpAcceptedSignal({ success: true, message: "OTP verified" })).toBe(false);
    expect(t2hubOtpAcceptedSignal({ id: 9, login: { status: "connected" } })).toBe(true);
    expect(t2hubOtpAcceptedSignal({ id: 9, login: { status: "failed" } })).toBe(false);
    expect(t2hubOtpNegative({ id: 9, login: { status: "failed" } })).toBe(true);
    expect(t2hubOtpNegative({ message: "Code expired" })).toBe(false);
    expect(t2hubOtpPayloadRetry(422, { errors: { code: ["required"] } })).toBe(false);
    expect(actions).toContain("t2hubOtpPayload(otp)");
    expect(actions).toContain("t2hubPollPassenger(config, passenger, { attempts: 16, waitConnected: true })");
    expect(actions).toContain('if (!passenger.connected)');
    expect(actions).not.toContain("otpAccepted && !sawNegative");
  });

  test("fall through only on definitive refusal; stop rate/network/server", () => {
    for (const status of [400, 401, 403, 404, 409, 422]) {
      expect(loginFailureCanFallThrough({ status, data: {} })).toBe(true);
      expect(loginFailureMustStop({ status, data: {} })).toBe(false);
    }
    expect(
      loginFailureCanFallThrough({
        status: 200,
        data: { recaptcha_required: true },
      }),
    ).toBe(true);
    for (const status of [0, 429, 500, 503]) {
      expect(loginFailureCanFallThrough({ status, data: {} })).toBe(false);
      expect(loginFailureMustStop({ status, data: {} })).toBe(true);
    }
  });

  test("t2hub passenger exact login.status shape", () => {
    const connected = parseT2hubPassenger({
      data: { passenger: {
        id: 42, email: "candidate@example.test", name: "Candidate",
        login: { status: "connected" },
      } },
    });
    expect(connected?.id).toBe("42");
    expect(connected?.connected).toBe(true);
    expect(connected?.token).toBeNull();
    const otp = parseT2hubPassenger({
      passenger: { id: "p1", login: { status: "otp_required" } },
    });
    expect(otp?.otpRequired).toBe(true);
    expect(parseT2hubPassenger({ id: 7, email: "a@example.test", status: "connected" })?.connected).toBe(false);
    expect(parseT2hubPassengers({ passengers: [
      { id: 1, email: "a@example.test", login: { status: "connecting" } },
      { id: 2, email: "b@example.test", login: { status: "failed" } },
    ] }).map((x) => x.loginStatus)).toEqual(["connecting", "failed"]);
    expect(t2hubOtpSentSignal({ id: 1, login: { status: "otp_required" } })).toBe(true);
    expect(t2hubOtpSentSignal({ success: true, message: "OTP sent" })).toBe(false);
    expect(normalizeExternalApiBase("https://t2hub.app/takamol/agent/dashboard"))
      .toBe("https://t2hub.app/api/takamol/agent/v1");
  });

  test("connected until stored; stale token cannot expire fresh OTP login", () => {
    const futureMs = Date.now() + 3600_000;
    expect(parseT2hubConnectedUntilMs(new Date(futureMs).toISOString()))
      .toBe(futureMs - (futureMs % 1000) + (futureMs % 1000));
    expect(parseT2hubConnectedUntilMs(Math.floor(futureMs / 1000)))
      .toBe(Math.floor(futureMs / 1000) * 1000);
    expect(parseT2hubConnectedUntilMs(String(futureMs))).toBe(futureMs);
    const p = parseT2hubPassenger({
      id: 9, email: "a@example.test",
      login: { status: "connected", until: Math.floor(futureMs / 1000) },
    });
    expect(p?.connected).toBe(true);
    expect(p?.connectedUntil).toBe(new Date(Math.floor(futureMs / 1000) * 1000).toISOString());
    expect(connectedUntilMigration).toContain("connected_until");
    // Status: linked passenger/until checked before any preserved token.
    const statusFn = actions.slice(
      actions.indexOf("function paccoCredentialStatus"),
      actions.indexOf("function paccoCredentialBookingReady"),
    );
    expect(statusFn.indexOf('r.provider === "t2hub"'))
      .toBeLessThan(statusFn.indexOf("if (r.token)"));
    expect(statusFn).toContain("r.connectedUntil");
    // Save/sync: until persisted, expired preserved token cleared,
    // exact passenger/email row wins the link, brief sync grace.
    expect(actions).toContain("connectedUntil: untilMs === null ? null : new Date(untilMs)");
    expect(actions).toContain("token: tokenUsable ? preservedToken : null");
    expect(actions).toContain("b.externalPassengerId === opts.externalPassengerId");
    expect(actions).toContain("const syncGrace");
    expect(actions).toContain("staleToken ? { token: null, tokenExpiresAt: null }");
  });

  test("email_taken passenger_id reuse; update only while disconnected", () => {
    const taken = { error: {
      code: "email_taken", message: "Email already taken.", passenger_id: 123,
    } };
    expect(t2hubErrorCode(taken)).toBe("email_taken");
    expect(t2hubErrorPassengerId(taken)).toBe("123");
    expect(t2hubErrorPassengerId({ passenger_id: "p9" })).toBe("p9");
    expect(t2hubErrorPassengerId({ error: { code: "not_found" } })).toBe("");
    for (const status of ["connected", "connecting", "otp_required", "failed"]) {
      const p = parseT2hubPassenger({
        id: 5, email: "a@example.test", login: { status },
      });
      expect(t2hubPassengerUpdateAllowed(p)).toBe(false);
    }
    const disconnected = parseT2hubPassenger({
      id: 5, email: "a@example.test", login: { status: "disconnected" },
    });
    expect(disconnected?.loginStatus).toBe("disconnected");
    expect(t2hubPassengerUpdateAllowed(disconnected)).toBe(true);
    expect(t2hubPassengerUpdateAllowed(null)).toBe(false);
    // Exact failed reason shape drives wrong_login refresh, never lock retry.
    const failed = parseT2hubPassenger({
      id: 5, email: "a@example.test",
      login: { status: "failed", reason: { code: "wrong_login", message: "Wrong login." } },
    });
    expect(failed?.loginErrorCode).toBe("wrong_login");
    expect(failed?.loginError).toBe("Wrong login.");
    // Wiring: reuse before update, connected adds candidate, OTP resumes.
    expect(actions).toContain("t2hubErrorPassengerId(created.data)");
    expect(actions).toContain("t2hubPassengerUpdateAllowed(existing)");
    expect(actions).toContain("/passengers?email=${encodeURIComponent(email)}");
    expect(actions).toContain('if (!passenger.connected && !resumeOtp && !locked)');
    expect(actions).toContain('t2hubErrorCode(start.data) === "login_in_progress"');
    expect(actions).toContain('passenger.loginErrorCode !== "wrong_login"');
    expect(actions).not.toContain("Refresh the exact credential fields before connect");
  });
});

describe("SVP login wiring", () => {
  test("unified server chain: upstream if enabled else Pacco/real/panel, tenant everywhere", () => {
    expect(actions).toContain("qiwaLoginStart");
    expect(actions).toContain("loadT2hubConfigState(ctx)");
    expect(actions).toContain("Old VEO system stays");
    expect(actions).not.toContain("t2hubConnectPayloadVariants");
    expect(actions).toContain("t2hubPollPassenger(config, passenger)");
    expect(actions).toContain("qiwaLoginRoute");
    expect(app).not.toContain("api.qiwaLoginRoute");
    expect(actions).toContain("startT2hubLogin");
    expect(actions).toContain("startOwnQiwaLogin");
    expect(actions).toContain('"x-tenant-name": "svp-international"');
    expect(app).toContain("api.qiwaLoginStart");
    expect(app).not.toContain("api.qiwaRealLogin({");
    expect(app).toContain("api.t2hubQiwaOtp");
    expect(app).toContain("api.t2hubQiwaResend");
    expect(app).not.toContain("SVP token diye connect");
    expect(app).toContain("Qiwa Login — SVP");
    expect(app).not.toContain("t2hub API Login — SVP");
    expect(app).toContain("latest 6-digit code");
    expect(defaultUpstreamMigration).toContain("SET enabled = 1");
    expect(defaultUpstreamMigration).toContain("api_key_enc <> ''");
  });

  test("manual OTP legislator first; candidate provider/bookingReady honest", () => {
    const manual = actions.slice(
      actions.indexOf("paccoQiwaManualOtp"),
      actions.indexOf("paccoQiwaTokenConnect"),
    );
    expect(manual.indexOf('fe_app: "legislator"')).toBeGreaterThan(-1);
    expect(manual.indexOf('fe_app: "legislator"')).toBeLessThan(
      manual.lastIndexOf("paccoCallApi"),
    );
    expect(actions).toContain("bookingReady: paccoCredentialBookingReady(row)");
    expect(app).toContain("Connected — Booking live data load hobe");
    expect(app).toContain("disabled={!c.bookingReady");
    expect(migration).toContain("external_passenger_id");
    expect(subAgent).toContain('"qiwaLoginRoute"');
    expect(subAgent).toContain('"qiwaLoginStart"');
    expect(subAgent).toContain('"t2hubQiwaOtp"');
  });

  test("Agent API passenger id first, upstream OTP, token validate before save", () => {
    expect(routes).toContain('"paccoSavePassengerShell"');
    expect(routes).toContain('"qiwaLoginStart"');
    expect(routes).toContain('row.provider === "t2hub" ? "t2hubQiwaOtp"');
    expect(routes).toContain('"paccoQiwaTokenConnect"');
    expect(routes).toContain("booking_ready: bookingReady");
    expect(routes).not.toContain('call("paccoQiwaLogin"');
  });
});

describe("t2hub centre live parser", () => {
  test("occupations dedupe category_name, preserve category/occupation ids", () => {
    const rows = Array.from({ length: 110 }, (_, i) => ({
      category_id: i < 55 ? 159 : 160,
      occupation_id: 2000 + i,
      name: i === 54 ? "Load and unload workers" : `Occupation ${i}`,
      category_name: i < 55 ? "Load and unload workers" : "Construction Worker",
      occupation_key: `occ_${i}`,
    }));
    const categories = parseT2hubCategories({ occupations: rows });
    expect(categories).toHaveLength(2);
    expect(categories.map((c) => c.name)).toEqual([
      "Construction Worker", "Load and unload workers",
    ]);
    const load = categories.find((c) => c.name === "Load and unload workers")!;
    expect(load.categoryIds).toEqual(["159"]);
    expect(load.occupations).toHaveLength(55);
    expect(load.occupations).toContainEqual(expect.objectContaining({
      id: "2054", name: "Load and unload workers",
      categoryId: "159", categoryName: "Load and unload workers",
    }));
    // Category identity is the exact category_id: same label under
    // two ids stays two select rows, each sending only its own id
    // to available-dates (never a merged fan-out).
    const sameLabel = parseT2hubCategories({ occupations: [
      { category_id: 159, occupation_id: 2061, name: "Load and unload workers", category_name: "Load and unload workers", occupation_key: "load" },
      { category_id: 999, occupation_id: 2062, name: "Loader", category_name: "Load and unload workers", occupation_key: "loader" },
      { id: 52, name: "No exact category id" },
      { category_id: "0159.0", occupation_id: "02063", name: "Load helper", category_name: "Warehouse", occupation_key: "helper" },
    ] });
    expect(sameLabel.map((c) => [c.id, c.name, c.categoryIds])).toEqual([
      ["159", "Load and unload workers", ["159"]],
      ["999", "Load and unload workers", ["999"]],
    ]);
    expect(sameLabel[0]!.occupations.map((o) => o.id)).toEqual(["2061", "2063"]);
    // Exact id+name selection beats a same-label / same-id first hit.
    expect(selectT2hubCategory(sameLabel, "999", "Load and unload workers")?.id).toBe("999");
    expect(selectT2hubCategory(sameLabel, "159")?.id).toBe("159");
    expect(normalizeT2hubId("0159.0")).toBe("159");
    expect(normalizeT2hubId(2061.5)).toBe("");
    expect(normalizeT2hubId("load")).toBe("");
    // Exact occupation_id wins over a same-name occupation in
    // another category; ambiguous name-only never guesses.
    expect(selectT2hubOccupation(sameLabel, "2062", "Load and unload workers"))
      .toMatchObject({ id: "2062", categoryId: "999" });
    expect(selectT2hubOccupation(sameLabel, null, "Load and unload workers")?.id)
      .toBe("2061");
    const duplicateName = parseT2hubCategories({ occupations: [
      { category_id: 1, occupation_id: 11, name: "Worker", category_name: "A", occupation_key: "a" },
      { category_id: 2, occupation_id: 22, name: "Worker", category_name: "B", occupation_key: "b" },
    ] });
    expect(selectT2hubOccupation(duplicateName, null, "Worker")).toBeUndefined();
    expect(actions).toContain("t2hubLiveCategoryPairs");
    expect(actions).toContain("selectT2hubCategory(");
    expect(actions).toContain("config, [exactCategoryId], args.city");
    expect(actions).toContain("livePair.categoryId");
    expect(app).toContain("livePair?.categoryId ?? category.id");
    expect(routes).toContain("data.occupations");
  });

  test("login has Send OTP + already-have-code, manual OTP only", () => {
    const panel = app.slice(app.indexOf("function QiwaLoginPanel"),
      app.indexOf("// ---------- candidate list"));
    expect(panel).toContain("Send OTP via Qiwa");
    expect(panel).toContain("I already have the code");
    expect(panel).not.toContain("Auto connect");
    expect(panel).not.toContain("autoConnect");
    expect(panel).not.toContain("SVP token diye connect");
    expect(panel).not.toContain("Open Yopmail");
    expect(panel).not.toContain("Login ready check");
    expect(app).not.toContain("Live centre/session search. Search count use hote pare.");
    expect(app).not.toContain("category t2hub API theke load hoiche");
  });

  test("lists cached, candidate sync selective, OTP known-passenger fast path", () => {
    expect(actions).toContain("t2hubOccupationsGet");
    expect(actions).toContain("t2hubAvailableDatesGet");
    expect(actions).toContain("t2hubListInFlight");
    expect(actions).toContain("needSync");
    expect(actions).toContain("passwordUnchanged");
    const search = actions.slice(actions.indexOf("async function t2hubSearchRows"),
      actions.indexOf("async function t2hubValidateExamSelection"));
    expect(search).not.toContain("t2hubAccountStatus");
  });

  test("available-dates exact live date/city pairs only", () => {
    const today = "2026-12-20";
    const payload = { dates: [
      { date: "2026-12-24", city: "Dhaka" },
      { date: "2026-12-22", city: "Dhaka" },
      { date: "2026-12-23", city: "Sylhet" },
      { date: "2026-12-19", city: "Dhaka" },
      { date: "2026-12-25" },
      { city: "Cumilla" },
      "2026-12-26",
    ] };
    expect(parseT2hubAvailableDatePairs(payload, { today })).toEqual([
      { date: "2026-12-22", city: "Dhaka" },
      { date: "2026-12-23", city: "Sylhet" },
      { date: "2026-12-24", city: "Dhaka" },
    ]);
    expect(parseT2hubDates(payload, { today, city: "Dhaka" }))
      .toEqual(["2026-12-22", "2026-12-24"]);
    expect(resolveT2hubCities({
      availableDates: payload, occupations: { data: [{ cities: ["Khulna"] }] },
      liveCategoryCount: 82,
    })).toEqual({ cities: ["Dhaka", "Sylhet"], source: "available-dates" });
    expect(resolveT2hubCities({
      availableDates: { dates: ["2026-12-22"] }, liveCategoryCount: 82,
    })).toEqual({ cities: [], source: "none" });
    expect(parseT2hubCities({ dates: [{ date: "2026-12-22", city: "Dhaka" }] }))
      .toEqual(["Dhaka"]);
  });

  test("available-dates exact query only", () => {
    expect(t2hubAvailableDatesPaths({ categoryId: "159" }))
      .toEqual(["/available-dates?category_id=159"]);
    expect(t2hubAvailableDatesPaths({ categoryId: "159", city: "Dhaka" }))
      .toEqual(["/available-dates?category_id=159&city=Dhaka"]);
    expect(t2hubAvailableDatesPaths({ city: "Dhaka" })).toEqual([]);
    expect(t2hubAvailableDatesPaths({ categoryId: "0159.0" }))
      .toEqual(["/available-dates?category_id=159"]);
    expect(t2hubAvailableDatesPaths({ categoryId: "2061.5" })).toEqual([]);
    expect(actions).toContain("parseT2hubAvailableDatePairs");
    expect(app.slice(app.indexOf("function CentersView"), app.indexOf("// ---------- price list ----------"))).not.toContain('type="date"');
    expect(app).toContain("options.data?.pairs");
  });

  test("centre failure surfaces exact upstream reason, never generic", () => {
    const cases: [{ status: number; data: unknown }, string][] = [
      [{ status: 403, data: { error: { code: "search_limit_reached", message: "Search limit reached." } } },
        "Live search ekhon available na"],
      [{ status: 503, data: { error: { code: "svp_unavailable", message: "SVP unavailable." } } },
        "answer dicche na"],
      [{ status: 403, data: { error: { code: "ip_not_allowed", message: "IP not allowed." } } },
        "Live data ekhon available na"],
      [{ status: 422, data: { error: { code: "invalid_request", message: "The category id field is required.", fields: { category_id: ["required"] } } } },
        "category id field is required"],
      [{ status: 429, data: { error: { code: "rate_limited", message: "Slow down.", retry_after: 30 } } },
        "30 second"],
    ];
    for (const [r, needle] of cases) {
      const message = t2hubCentreFailureMessage(r, "city/date");
      expect(message).toContain(needle);
      // Must survive browser sanitizing unchanged — the old
      // login-worded text became "The request could not be
      // completed" and City/Date just looked broken.
      expect(sanitizeBrowserError(message)).toBe(message);
      expect(message).not.toContain("could not be completed");
    }
    // Step-aware exact state: seat-search failure must not say
    // City/Date failed when dates already loaded.
    expect(t2hubCentreFailureMessage(cases[0]![0], "seat search"))
      .toContain("Session load hoi nai");
    expect(t2hubCentreFailureMessage(cases[0]![0], "city/date"))
      .toContain("City/Date load hoi nai");
    // Upstream count/config wording is admin-only; agents see the
    // generic live-unavailable text plus their own VEO quota.
    expect(t2hubCentreFailureMessage(cases[0]![0], "city/date", { admin: true }))
      .toContain("search count sesh");
    expect(t2hubCentreFailureMessage(cases[0]![0], "city/date"))
      .not.toContain("search count");
    expect(actions).toContain('t2hubCentreFailureMessage(failure, "city/date", { admin: user.role === "admin" })');
    expect(actions).toContain('t2hubCentreFailureMessage(pairFailure, "city/date", { admin: user.role === "admin" })');
    expect(actions).not.toContain('t2hubFailureMessage(failure, "available dates")');
    expect(app).toContain("options.error instanceof Error");
  });

  test("centre rows keep visible fields, drop ids, capacity is not seats", () => {
    const rows = parseT2hubCentreRows(
      {
        data: {
          sessions: [
            {
              session_token: "sess-token",
              id: "raw-session",
              test_center: {
                name: "Example TTC",
                city: "Dhaka",
                address: "Road 1",
              },
              exam_date: "2027-01-10",
              start_time: "09:00:00",
              end_time: "11:00:00",
              available_seats: 0,
              category_name: "Load and Unload",
            },
            {
              center_name: "Capacity Only",
              city: "Dhaka",
              date: "2027-01-11",
              time: "2:00 PM",
              capacity: 50,
            },
            { date: "2027-01-12" },
          ],
        },
      },
      { category: "Load and Unload", city: "Dhaka" },
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      sessionToken: "sess-token",
      centreName: "Example TTC",
      date: "2027-01-10",
      startTime: "09:00",
      seats: 0,
    });
    expect(rows[1]?.seats).toBeNull();
    expect(rows[1]?.startTime).toBe("14:00");
    expect(JSON.stringify(rows)).not.toContain("raw-session");
    expect(actions).toContain("sessionToken: _sessionToken");
    expect(t2hubSearchId({ data: { search: { id: 99 } } })).toBe("99");
  });

  test("Takamol Center page is separate Category/City/Exam Date/Search/Clear live only", () => {
    const page = app.slice(
      app.indexOf("function CentersView"),
      app.indexOf("// ---------- price list ----------"),
    );
    expect(page).toContain("Find Exam Center");
    expect(page).toContain('Category');
    expect(page).toContain('label="City"');
    expect(page).toContain('label="Exam Date"');
    expect(page).toContain("Select Exam Date");
    expect(page).toContain("Search");
    expect(page).toContain("Clear");
    expect(page).toContain("api.t2hubCentreOptions");
    expect(page).toContain("api.t2hubCentreSearch");
    expect(page).not.toContain("Center List");
    expect(page).not.toContain("occupationCityCentreSessions");
    expect(page).not.toContain("takamolCentreSearch");
    expect(page).not.toContain("Admin loaded");
    expect(page).not.toContain("seats stale");
    expect(actions).toContain("t2hubCentreOptions");
    expect(actions).toContain('"/occupations"');
    expect(actions).toContain("t2hubAvailableDatesPaths");
    expect(actions).toContain("t2hubLiveCategoryPairs");
    expect(actions).toContain("citySource");
    expect(actions).toContain("t2hubAvailableDatesPaths({");
    expect(page).toContain("keepPreviousData");
    expect(page).toContain("categoryId ? { categoryId } : {}");
    expect(page).not.toContain("city ? { city } : {}");
    expect(page).toContain("date: examDate");
    expect(actions).toContain("parseT2hubDates");
    expect(actions).toContain("pairs");
    expect(actions).toContain("t2hubSearchPayload({");
    expect(actions).toContain('"/searches"');
    expect(actions).toContain("Old VEO centre data show hocche");
  });
});

describe("old Qiwa Login UI on imported passenger connect", () => {
  test("login messages carry no upstream name and survive sanitizing", () => {
    const start = actions.indexOf("async function startT2hubLogin");
    const verify = actions.indexOf("async function verifyT2hubOtp");
    const own = actions.indexOf("async function startOwnQiwaLogin");
    const loginSlice = actions.slice(start, own);
    expect(verify).toBeGreaterThan(start);
    // User-visible login text only: quoted strings with a message.
    for (const m of loginSlice.matchAll(/message:\s*"([^"]+)"/g)) {
      expect(m[1]).not.toMatch(/t2hub/i);
      expect(sanitizeBrowserError(m[1])).toBe(m[1]);
    }
    const route = actions.slice(actions.indexOf("\n  qiwaLoginRoute:"),
      actions.indexOf("\n  qiwaLoginStart:"));
    expect(route).toContain("Latest 6-digit code manual dite hobe");
    expect(route).not.toContain("6-digit OTP");
    expect(sanitizeBrowserError(
      "Sign in dile email-e code asbe, latest 6-digit code manual dite hobe."))
      .toBe("Sign in dile email-e code asbe, latest 6-digit code manual dite hobe.");
    const failure = actions.slice(actions.indexOf("function t2hubFailureMessage"),
      actions.indexOf("function t2hubSearchResetFailureMessage"));
    expect(failure).not.toMatch(/t2hub (API|passenger|token|code)/);
    expect(failure).toContain("account_locked");
    expect(failure).toContain("otp_invalid");
  });

  test("code verify GET-polls to connected, pending outlives mailbox", () => {
    expect(actions).toContain("waitConnected: true");
    expect(actions).toContain("ttlMs: 10 * 60_000");
    expect(actions).toContain('code === "otp_not_expected"');
    expect(actions).toContain('code === "svp_unavailable"');
    expect(actions).toContain("code abar submit koro na");
    // Expired connected-until recovers via disconnect before connect.
    expect(actions).toContain(
      'passenger.loginStatus === "connected" && !passenger.connected');
    // Candidate list refresh keeps Active/passport current.
    expect(app).toContain('queryKey: ["pacco-credentials", token],\n    queryFn: () => api.paccoQiwaList({ token }),\n    refetchInterval: 60_000,');
    expect(app).toContain("setSecondsLeft(180)");
  });
});

describe("candidate delete disconnect/delete order", () => {
  const passenger = (status: string, extra: Record<string, unknown> = {}) => ({
    status: 200,
    data: { id: 42, email: "cand@example.test", login: { status }, ...extra },
  });
  const scripted = (answers: Array<{ status: number; data: unknown }>) => {
    const calls: string[] = [];
    const queue = [...answers];
    const call = async (method: "GET" | "POST", path: string) => {
      calls.push(`${method} ${path}`);
      const next = queue.shift();
      if (!next) throw new Error(`unexpected call ${method} ${path}`);
      return next;
    };
    return { calls, call };
  };
  const noSleep = async () => {};

  test("connected candidate disconnects, confirms disconnected, then deletes", async () => {
    const { calls, call } = scripted([
      passenger("connected"),
      passenger("disconnected"),
      passenger("disconnected"),
      { status: 200, data: { deleted: true } },
    ]);
    await deleteT2hubPassenger(call, "42", { sleep: noSleep });
    expect(calls).toEqual([
      "GET /passengers/42",
      "POST /passengers/42/disconnect",
      "GET /passengers/42",
      "POST /passengers/42/delete",
    ]);
  });

  test("code-waiting candidate disconnects before delete; disconnected deletes directly", async () => {
    const waiting = scripted([
      passenger("otp_required"),
      passenger("disconnected"),
      passenger("disconnected"),
      { status: 200, data: { deleted: true } },
    ]);
    await deleteT2hubPassenger(waiting.call, "42", { sleep: noSleep });
    expect(waiting.calls[1]).toBe("POST /passengers/42/disconnect");
    expect(waiting.calls[3]).toBe("POST /passengers/42/delete");

    const idle = scripted([
      passenger("disconnected"),
      { status: 200, data: { deleted: true } },
    ]);
    await deleteT2hubPassenger(idle.call, "42", { sleep: noSleep });
    expect(idle.calls).toEqual([
      "GET /passengers/42",
      "POST /passengers/42/delete",
    ]);
  });

  test("passenger_connected race disconnects and retries delete once", async () => {
    const { calls, call } = scripted([
      passenger("disconnected"),
      { status: 409, data: { error: { code: "passenger_connected", message: "x" } } },
      passenger("disconnected"),
      passenger("disconnected"),
      { status: 200, data: { deleted: true } },
    ]);
    await deleteT2hubPassenger(call, "42", { sleep: noSleep });
    expect(calls).toEqual([
      "GET /passengers/42",
      "POST /passengers/42/delete",
      "POST /passengers/42/disconnect",
      "GET /passengers/42",
      "POST /passengers/42/delete",
    ]);
  });

  test("Choice Work deletes local only: disconnect if needed, no upstream delete", async () => {
    const connected = scripted([
      passenger("connected", { choice_done: true }),
      passenger("disconnected", { choice_done: true }),
      passenger("disconnected", { choice_done: true }),
    ]);
    await expect(deleteT2hubPassenger(connected.call, "42", { sleep: noSleep }))
      .resolves.toBe("local_only");
    expect(connected.calls).toEqual([
      "GET /passengers/42",
      "POST /passengers/42/disconnect",
      "GET /passengers/42",
    ]);
    expect(connected.calls).not.toContain("POST /passengers/42/delete");

    const idle = scripted([
      passenger("disconnected", { choice_done: true }),
    ]);
    await expect(deleteT2hubPassenger(idle.call, "42", { sleep: noSleep }))
      .resolves.toBe("local_only");
    expect(idle.calls).toEqual(["GET /passengers/42"]);
  });

  test("has_choice_work on delete stops upstream and returns local only", async () => {
    const { calls, call } = scripted([
      passenger("disconnected"),
      { status: 409, data: { error: { code: "has_choice_work", message: "x" } } },
      passenger("connected", { choice_done: true }),
      passenger("disconnected", { choice_done: true }),
      passenger("disconnected", { choice_done: true }),
    ]);
    await expect(deleteT2hubPassenger(call, "42", { sleep: noSleep }))
      .resolves.toBe("local_only");
    expect(calls).toEqual([
      "GET /passengers/42",
      "POST /passengers/42/delete",
      "GET /passengers/42",
      "POST /passengers/42/disconnect",
      "GET /passengers/42",
    ]);
    expect(calls.filter((c) => c.endsWith("/delete"))).toHaveLength(1);
  });

  test("still connected after disconnect never reaches delete", async () => {
    const { calls, call } = scripted([
      passenger("connected"),
      passenger("connected"),
      passenger("connected"),
      passenger("connected"),
    ]);
    await expect(deleteT2hubPassenger(call, "42",
      { sleep: noSleep, pollAttempts: 2 }))
      .rejects.toThrow("ekhono connected ache");
    expect(calls).not.toContain("POST /passengers/42/delete");
  });

  test("already-gone passenger counts as deleted; booking refusal is plain", async () => {
    const gone = scripted([
      { status: 404, data: { error: { code: "not_found", message: "x" } } },
    ]);
    await deleteT2hubPassenger(gone.call, "42", { sleep: noSleep });
    expect(gone.calls).toEqual(["GET /passengers/42"]);

    const busy = scripted([
      passenger("connected"),
      { status: 409, data: { error: { code: "booking_in_progress", message: "x" } } },
    ]);
    await expect(deleteT2hubPassenger(busy.call, "42", { sleep: noSleep }))
      .rejects.toThrow("booking/payment ekhono pending ache");
    expect(t2hubPassengerDeleteFailureMessage({
      status: 409, data: { error: { code: "booking_in_progress" } },
    })).toContain("Pay later dile booking cancel hoi na");
    expect(busy.calls).not.toContain("POST /passengers/42/delete");
  });

  test("delete failure messages are plain and survive sanitizing", () => {
    for (const code of [
      "passenger_connected", "booking_in_progress",
      "login_in_progress", "invalid_key", "rate_limited", "svp_unavailable",
    ]) {
      const message = t2hubPassengerDeleteFailureMessage({
        status: 409, data: { error: { code, message: "upstream detail" } },
      });
      expect(message).toContain("Candidate delete hoi nai");
      expect(message).not.toMatch(/t2hub|otp|password|api[_-]?key/i);
      expect(sanitizeBrowserError(message)).toBe(message);
    }
    expect(t2hubPassengerDeleteFailureMessage({ status: 0, data: {} }))
      .toContain("reach kora jay nai");
  });

  test("handler keeps shared passenger and modal waits for the answer", () => {
    const handler = actions.slice(actions.indexOf("\n  paccoQiwaDelete:"),
      actions.indexOf("\n  paccoQiwaTokenValid:"));
    expect(handler).toContain("deleteT2hubPassenger(");
    expect(handler).toContain("eq(schema.qiwaCredentials.externalPassengerId");
    expect(handler).toContain("ne(schema.qiwaCredentials.id, cred.id)");
    expect(handler).not.toContain("405");
    expect(handler).not.toContain('t2hubFailureMessage(r, "passenger delete")');
    // Local candidate only: booking rows are unlinked, never
    // deleted, and bill/Choice Work/balance history is untouched.
    expect(handler).toContain("await db.update(schema.examBookings)");
    expect(handler).toContain(".set({ credentialId: null })");
    expect(handler).toContain(".delete(schema.qiwaCredentials)");
    expect(handler).not.toContain(".delete(schema.examBookings)");
    expect(handler).not.toContain(".delete(schema.transactions)");
    expect(handler).not.toContain(".delete(schema.workClaims)");
    expect(handler).not.toContain(".delete(schema.bookingBalanceCharges)");
    expect(handler).not.toContain(".delete(schema.serviceBalanceCharges)");
    expect(app).toContain("Choice Work and bill/balance history are not deleted");
    expect(app).toContain("onDelete: (id: number) => Promise<boolean>");
    expect(app).toContain('deleting ? "Deleting…" : "Confirm delete"');
    expect(app).toContain("if (ok) setConfirmDelete(null)");
  });
});

describe("expired candidate reboot + hidden saved password", () => {
  test("reboot exact passenger: fresh code, no duplicate connect on otp_required", () => {
    const start = actions.slice(actions.indexOf("async function startT2hubLogin"),
      actions.indexOf("async function verifyT2hubOtp"));
    // Fresh-code path abandons a code-waiting login before connect.
    expect(start).toContain(
      'opts.forceConnect && passenger.loginStatus === "otp_required"');
    expect(start).toContain('t2hubPassengerPath(passenger.id, "disconnect")');
    expect(start).toContain('const resumeOtp = passenger.loginStatus === "otp_required";');
    expect(start).not.toContain("!opts.forceConnect");
    // A saved link to another email never connects that passenger.
    expect(actions).toContain("Saved link points at a different candidate");
    expect(actions).toContain(
      "const exact = await t2hubFindPassengerByEmail(config, normalized);");
    // Reboot refreshes a disconnected exact passenger with the saved
    // login instead of trusting a possibly stale upstream copy.
    const reboot = actions.slice(actions.indexOf("\n  paccoQiwaReboot:"),
      actions.indexOf("\n  paccoPassengerUpdate:"));
    expect(reboot).toContain("forceConnect: true,");
    expect(reboot).not.toContain("passwordUnchanged: true");
    expect(reboot).toContain("externalPassengerId: cred.externalPassengerId");
    // Visible feedback: row busy label, panel scroll, list error.
    expect(app).toContain('busyId === c.id ? "Rebooting…" : "Reboot"');
    expect(app).toContain("panelRef.current?.scrollIntoView");
    expect(app).toContain('onRebootState?.(rebootTarget.credentialId, "busy")');
    expect(app).toContain('onRebootState?.(rebootTarget.credentialId, "otp")');
    expect(app).toContain('onRebootState?.(rebootTarget.credentialId, "error", r.message)');
  });

  test("password dots under email; value only via owner-scoped eye reveal", () => {
    // List carries only the flag, never the value.
    expect(actions).toContain("hasPassword: Boolean(r.passwordEnc)");
    expect(actions).toContain("hasPassword: z.boolean()");
    const list = actions.slice(actions.indexOf("\n  paccoQiwaList:"),
      actions.indexOf("\n  paccoQiwaRevealPassword:"));
    expect(list).not.toContain("password: plain");
    expect(list).not.toContain("paccoDecryptPassword");
    // Reveal scopes by caller user id + credential id.
    const reveal = actions.slice(actions.indexOf("\n  paccoQiwaRevealPassword:"),
      actions.indexOf("\n  paccoQiwaDelete:"));
    expect(reveal).toContain("paccoLoadCredential(ctx, user.id, args.credentialId)");
    expect(reveal).toContain("if (!cred) throw new Error(\"Candidate not found.\")");
    expect(subAgent).toContain('"paccoQiwaRevealPassword"');
    // UI: dots + eye under email, fetch on show, clear on hide.
    expect(app).toContain("function CandidatePassword({");
    expect(app).toContain('shown ?? "••••••••"');
    expect(app).toContain("api\n            .paccoQiwaRevealPassword({ token, credentialId })");
    expect(app).toContain("hasPassword={c.hasPassword}");
    expect(app.indexOf("{c.email}")).toBeLessThan(
      app.indexOf("hasPassword={c.hasPassword}"));
  });
});
