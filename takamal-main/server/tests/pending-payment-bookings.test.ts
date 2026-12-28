import { describe, expect, mock, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Actions } from "../src/actions";
import { issueSelectionRef } from "../src/browser-response";
import * as schema from "../src/schema";

const read = (rel: string) =>
  readFileSync(new URL(rel, import.meta.url), "utf8");

describe("Exam Booking has no My Bookings list and no pending-payment card", () => {
  test("UI has no My Bookings section and no pending-payment card", () => {
    const app = read("../../client/src/App.tsx");
    const bookingList = read("../../client/src/bookingList.ts");
    expect(app).not.toContain(">\n            My Bookings");
    expect(app).not.toContain("Search reservation, occupation, centre, city");
    expect(app).not.toContain("pendingPayments.map");
    expect(app).not.toContain("pendingPaymentBookings");
    expect(app).not.toContain("Payment pending — if you already paid");
    expect(app).not.toContain('"Pay now"');
    expect(app).not.toContain('"Check payment"');
    expect(bookingList).not.toContain("pendingPaymentBookings");
  });

  test("payment success still opens Booking Info automatically", () => {
    const app = read("../../client/src/App.tsx");
    // Reserve already-paid + checkPayment paid both route to Booking Info.
    expect(app).toContain('if (r.state === "paid")');
    expect(app).toContain("await openConfirmedBookingInfo");
    expect(app).toContain("setBookingInfoOpen(true)");
    // HyperPay panel + return flow remain for the Reserve payment step.
    expect(app).toContain("<PaymentPanel");
    expect(app).toContain("paymentReturn");
  });
});

test("Railway dashboard opens and reuses checkout for an existing hold", async () => {
  const sqlite = new Database(":memory:");
  const migrations = new URL("../../drizzle/", import.meta.url);
  for (const file of readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(new URL(file, migrations), "utf8"));
  }
  const db = drizzle(sqlite, { schema });
  const ctx = { db: () => db, invalidateQueries() {} };
  db.insert(schema.users).values({
    id: 1, username: "agent", name: "Agent", passwordHash: "fixture", passwordSalt: "fixture", balance: 10_000,
  }).run();
  db.insert(schema.sessions).values({ token: "test-user-session", userId: 1 }).run();
  db.insert(schema.qiwaCredentials).values({
    id: 1, userId: 1, email: "fixture@example.invalid", passwordEnc: "fixture", token: "test-qiwa-session",
  }).run();
  db.insert(schema.examBookings).values({
    id: 17, veoUserId: 1, credentialId: 1, bookingId: "123456",
    testCenterName: "Test Centre", paymentStatus: "pending",
  }).run();

  const checkoutId = "fixture-hyperpay-checkout-id";
  const provider = mock(async (_url: RequestInfo | URL, _options?: RequestInit) =>
    Response.json({ checkout_id: checkoutId }));
  const originalFetch = globalThis.fetch;
  const originalOrigin = process.env.APP_ORIGIN;
  delete process.env.APP_ORIGIN;
  globalThis.fetch = provider as unknown as typeof fetch;
  const returnUrl = "https://takamal-production.up.railway.app/?paymentReturn=1&bookingId=17";
  const args = { token: "test-user-session", bookingId: 17, returnUrl };
  try {
    expect(await Actions.paccoBookingPaymentInit.handler(ctx, args)).toMatchObject({ checkoutId, reused: false });
    const [url, options] = provider.mock.calls[0]!;
    expect(new URL(String(url)).pathname).toEndWith("/individual_labor_space/payments");
    expect(JSON.parse(String(options?.body))).toMatchObject({
      payment: { payable_type: "Reservation", payable_id: 123456 },
      return_url: returnUrl,
    });

    expect(await Actions.paccoBookingPaymentInit.handler(ctx, args)).toMatchObject({ checkoutId, reused: true });
    for (const origin of ["https://takamal-production.up.railway.app.example.invalid", "http://takamal-production.up.railway.app"]) {
      await expect(Actions.paccoBookingPaymentInit.handler(ctx, { ...args, returnUrl: origin })).rejects.toThrow("Payment return URL is not allowed");
    }
    expect(provider).toHaveBeenCalledTimes(1);
    expect(db.select().from(schema.examBookings).all()).toHaveLength(1);
    expect(db.select().from(schema.users).get()?.balance).toBe(10_000);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = originalOrigin;
    sqlite.close();
  }
});

function prePaymentFixture() {
  const sqlite = new Database(":memory:");
  const migrations = new URL("../../drizzle/", import.meta.url);
  for (const file of readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(new URL(file, migrations), "utf8"));
  }
  const db = drizzle(sqlite, { schema });
  const ctx = { db: () => db, invalidateQueries() {} };
  db.insert(schema.users).values({
    id: 1, username: "agent", name: "Agent", passwordHash: "fixture", passwordSalt: "fixture", balance: 10_000,
  }).run();
  db.insert(schema.sessions).values({ token: "test-user-session", userId: 1 }).run();
  db.insert(schema.qiwaCredentials).values({
    id: 1, userId: 1, email: "fixture@example.invalid", passwordEnc: "fixture", token: "test-qiwa-session",
  }).run();
  db.insert(schema.examSessions).values({
    session: "12345", token: "opaque-session-token", testCenterName: "Test Centre",
    occupationId: "2351", city: "Dhaka", date: "2099-12-24",
    availableSeats: 1, seatsUpdatedAt: 1, source: "admin_centre_store",
  }).run();
  db.insert(schema.examBookings).values({
    id: 17, veoUserId: 1, credentialId: 1, bookingId: "123456",
    examSession: "opaque-session-token", occupation: "2351", city: "Dhaka",
    availableDate: "2099-12-24", testCenterName: "Test Centre",
    paymentStatus: "pending",
  }).run();
  return { sqlite, db, ctx };
}

function setPrePaymentEnvironment() {
  const keys = [
    "N8N_PRE_PAYMENT_CHECK_URL",
    "N8N_PRE_PAYMENT_CHECK_USERNAME",
    "N8N_PRE_PAYMENT_CHECK_PASSWORD",
    "N8N_PRE_PAYMENT_CHECK_REQUIRED",
    "APP_ORIGIN",
  ] as const;
  const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  process.env.N8N_PRE_PAYMENT_CHECK_URL = "http://localhost:5678/webhook/real-reservation-pre-payment-check";
  process.env.N8N_PRE_PAYMENT_CHECK_USERNAME = "fixture-user";
  process.env.N8N_PRE_PAYMENT_CHECK_PASSWORD = "fixture-password";
  process.env.N8N_PRE_PAYMENT_CHECK_REQUIRED = "true";
  delete process.env.APP_ORIGIN;
  return () => {
    for (const key of keys) {
      const value = original[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

function prePaymentProvider(options: {
  seats?: number;
  n8nAllowed?: boolean;
  reservationSessionId?: string;
  confirmedSessionId?: string;
  confirmedCenterName?: string;
  beforePayment?: (url: URL, init: RequestInit | undefined) => void;
}) {
  return mock(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/exam_reservations/123456")) {
      return Response.json({
        id: "123456",
        exam_session: { id: options.reservationSessionId ?? "12345" },
      });
    }
    if (url.pathname.endsWith(`/exam_sessions/${options.confirmedSessionId ?? "12345"}`)) {
      return Response.json({
        exam_session: {
          id: options.confirmedSessionId ?? "12345",
          exam_date: "2099-12-24",
          available_seats: options.seats ?? 4,
          test_center: { id: 99, name: options.confirmedCenterName ?? "Test Centre", city: "Dhaka" },
        },
      });
    }
    if (url.pathname.endsWith("/real-reservation-pre-payment-check")) {
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBe(
        `Basic ${Buffer.from("fixture-user:fixture-password").toString("base64")}`,
      );
      expect(JSON.parse(String(init?.body))).toMatchObject({
        eventType: "pre_payment_session_verified",
        reservationId: "123456",
        numericSessionId: "12345",
        confirmedSessionId: options.confirmedSessionId ?? "12345",
        expectedCenterName: "Test Centre",
        confirmedCenterName: options.confirmedCenterName ?? "Test Centre",
        availableSeats: options.seats ?? 4,
      });
      return Response.json({ paymentAllowed: options.n8nAllowed ?? true, reasons: ["fixture denial"] });
    }
    if (url.pathname.endsWith("/individual_labor_space/payments")) {
      options.beforePayment?.(url, init);
      return Response.json({ checkout_id: "fixture-hyperpay-checkout-id" });
    }
    return Response.json({ error: `Unexpected request ${url.pathname}` }, { status: 404 });
  });
}

test("Qiwa reservation and fresh session are verified before n8n and checkout", async () => {
  const { sqlite, db, ctx } = prePaymentFixture();
  const restoreEnv = setPrePaymentEnvironment();
  const originalFetch = globalThis.fetch;
  const order: string[] = [];
  const provider = prePaymentProvider({
    beforePayment: () => order.push("payment"),
  });
  globalThis.fetch = (async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith("/exam_reservations/123456")) order.push("reservation");
    if (path.endsWith("/exam_sessions/12345")) order.push("session");
    if (path.endsWith("/real-reservation-pre-payment-check")) order.push("n8n");
    return provider(input, init);
  }) as typeof fetch;
  try {
    const result = await Actions.paccoBookingPaymentInit.handler(ctx, {
      token: "test-user-session",
      bookingId: 17,
      returnUrl: "https://takamal-production.up.railway.app/?paymentReturn=1&bookingId=17",
    });
    expect(result).toMatchObject({ checkoutId: "fixture-hyperpay-checkout-id", reused: false });
    expect(order).toEqual(["reservation", "session", "n8n", "payment"]);
    expect(db.select().from(schema.examBookings).get()).toMatchObject({
      examSession: "12345",
      testCenterName: "Test Centre",
      availableSeats: 4,
    });
    expect(db.select().from(schema.examSessions).get()).toMatchObject({
      session: "12345",
      availableSeats: 4,
      source: "admin_centre_store",
    });
    expect(db.select().from(schema.examSessions).get()?.seatsUpdatedAt).toBeGreaterThan(1);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv();
    sqlite.close();
  }
});

test("zero fresh seats block n8n and payment checkout", async () => {
  const { sqlite, ctx } = prePaymentFixture();
  const restoreEnv = setPrePaymentEnvironment();
  const originalFetch = globalThis.fetch;
  const provider = prePaymentProvider({ seats: 0 });
  globalThis.fetch = provider as unknown as typeof fetch;
  try {
    await expect(Actions.paccoBookingPaymentInit.handler(ctx, {
      token: "test-user-session",
      bookingId: 17,
      returnUrl: "https://takamal-production.up.railway.app/?paymentReturn=1&bookingId=17",
    })).rejects.toThrow("no available seats");
    expect(provider.mock.calls.some(([input]) =>
      new URL(String(input)).pathname.endsWith("/real-reservation-pre-payment-check"),
    )).toBe(false);
    expect(provider.mock.calls.some(([input]) =>
      new URL(String(input)).pathname.endsWith("/individual_labor_space/payments"),
    )).toBe(false);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv();
    sqlite.close();
  }
});

test("a mismatched center or n8n denial blocks payment checkout", async () => {
  for (const scenario of [
    { options: { reservationSessionId: "99999" }, expectedError: "does not match the saved session" },
    { options: { confirmedCenterName: "Other Centre" }, expectedError: "Center mismatch" },
    { options: { n8nAllowed: false }, expectedError: "Pre-payment n8n check blocked payment" },
  ]) {
    const { sqlite, ctx } = prePaymentFixture();
    const restoreEnv = setPrePaymentEnvironment();
    const originalFetch = globalThis.fetch;
    const provider = prePaymentProvider(scenario.options);
    globalThis.fetch = provider as unknown as typeof fetch;
    try {
      await expect(Actions.paccoBookingPaymentInit.handler(ctx, {
        token: "test-user-session",
        bookingId: 17,
        returnUrl: "https://takamal-production.up.railway.app/?paymentReturn=1&bookingId=17",
      })).rejects.toThrow(scenario.expectedError);
      expect(provider.mock.calls.some(([input]) =>
        new URL(String(input)).pathname.endsWith("/individual_labor_space/payments"),
      )).toBe(false);
    } finally {
      globalThis.fetch = originalFetch;
      restoreEnv();
      sqlite.close();
    }
  }
});

test("required n8n configuration missing blocks before Qiwa or payment calls", async () => {
  const { sqlite, ctx } = prePaymentFixture();
  const restoreEnv = setPrePaymentEnvironment();
  delete process.env.N8N_PRE_PAYMENT_CHECK_URL;
  const originalFetch = globalThis.fetch;
  const provider = mock(async () => Response.json({ checkout_id: "unexpected" }));
  globalThis.fetch = provider as unknown as typeof fetch;
  try {
    await expect(Actions.paccoBookingPaymentInit.handler(ctx, {
      token: "test-user-session",
      bookingId: 17,
      returnUrl: "https://takamal-production.up.railway.app/?paymentReturn=1&bookingId=17",
    })).rejects.toThrow("N8N_PRE_PAYMENT_CHECK_URL is not configured");
    expect(provider).not.toHaveBeenCalled();
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv();
    sqlite.close();
  }
});

test("live Qiwa load-balancer placeholder resolves on the selected candidate without an admin row", async () => {
  const { sqlite, ctx, db } = prePaymentFixture();
  const originalFetch = globalThis.fetch;
  const requests: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    requests.push(`${init?.method ?? "GET"} ${url.pathname}`);
    if (url.pathname.endsWith("/exam_sessions/opaque-session-token")) {
      return Response.json({}, { status: 404 });
    }
    if (url.pathname.endsWith("/exam_sessions")) {
      return Response.json({ exam_sessions: [{
        id: "opaque-session-token",
        exam_date: "2099-12-24",
      }] });
    }
    if (url.pathname.endsWith("/countries/78")) {
      return Response.json({ country: { targeted: true, load_balancer: true } });
    }
    if (url.pathname.endsWith("/temporary_seats")) {
      return Response.json({ temporary_seat: {
        exam_session_id: 12345,
        exam_session: {
          id: 12345,
          token: "opaque-session-token",
          exam_date: "2099-12-24",
          time: "04:00",
          available_seats: 4,
          test_center: { id: 99, name: "Test Centre", city: "Dhaka" },
        },
      } });
    }
    if (url.pathname.endsWith("/exam_sessions/12345")) {
      return Response.json({}, { status: 404 });
    }
    return Response.json({ error: `Unexpected ${url.pathname}` }, { status: 404 });
  }) as typeof fetch;
  const loadedRef = issueSelectionRef({
    kind: "live", userId: 1, credentialId: 1, occupationId: "2351",
    categoryId: 234, city: "Dhaka", date: "2099-12-24", languageCode: "LOABB",
    sessionId: "opaque-session-token", countryId: 78, loadBalancer: true,
  });
  try {
    const result = await Actions.paccoBookingResolveSessions.handler(ctx, {
      token: "test-user-session",
      credentialId: 1,
      categoryId: 234,
      occupationId: "2351",
      city: "Dhaka",
      date: "2099-12-24",
      languageCode: "LOABB",
      countryId: 78,
      loadedRef,
    });
    expect(result).toMatchObject({
      resolvedCount: 1,
      unresolvedCount: 0,
      temporaryHoldCreated: true,
      sessions: [{ resolved: true, time: "04:00 AM", testCenterName: "Test Centre" }],
    });
    expect(requests.some((request) => request.includes("/temporary_seats"))).toBe(true);
    expect(db.select().from(schema.examSessions).get()).toMatchObject({
      session: "12345",
      testCenterName: "Test Centre",
      availableSeats: 4,
      source: "admin_centre_store",
    });
  } finally {
    globalThis.fetch = originalFetch;
    sqlite.close();
  }
});

test("a checkout error leaves a retry for the same pending booking", () => {
  const app = read("../../client/src/App.tsx");
  const banner = app.slice(
    app.indexOf("{paymentWatch && !bookingInfoOpen"),
    app.indexOf("<QiwaCandidatesPanel", app.indexOf("{paymentWatch && !bookingInfoOpen")),
  );
  expect(banner).toContain("paymentOpenError?.bookingId === paymentWatch.bookingId");
  expect(banner).toContain('paymentWatch.kind !== "credit"');
  expect(banner).toContain("openPayment(paymentWatch.bookingId, false, paymentWatch)");
  expect(banner).not.toContain("paccoBookingReserve");
});
