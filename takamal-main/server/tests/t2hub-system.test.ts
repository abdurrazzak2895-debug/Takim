import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  mergeT2hubBookingOrder, parseT2hubAccount, parseT2hubBookingCards,
  parseT2hubBookingOrder, t2hubBookingFailureMessage, t2hubOrderErrorId,
  parseT2hubChargeRequired, t2hubCentreExact, t2hubPassengerPayload,
  t2hubPdfBase64, t2hubPdfFailureMessage, t2hubPdfPath,
  t2hubPreparePayload, t2hubSearchPayload, t2hubStrictPaidProof,
  t2hubTokenPayloadVariants, t2hubOtpPayload, t2hubValidationFailure,
} from "../src/t2hub-system";
import { parseT2hubPassenger, t2hubConnectNegative, t2hubOtpSentSignal } from "../src/svp-login";

const actions = readFileSync(new URL("../src/actions.ts", import.meta.url), "utf8");
const app = readFileSync(new URL("../../client/src/App.tsx", import.meta.url), "utf8");

describe("t2hub passenger connect shapes", () => {
  test("exact login.status shapes only", () => {
    for (const status of ["disconnected", "connecting", "otp_required", "connected", "failed"]) {
      expect(parseT2hubPassenger({ id: 7, email: "a@b.c", login: { status } })?.loginStatus).toBe(status);
    }
    expect(parseT2hubPassenger({ id: 7, email: "a@b.c", login: { status: "connected" } })?.connected).toBe(true);
    expect(parseT2hubPassenger({ id: 7, email: "a@b.c", svp_status: "connected" })?.connected).toBe(false);
    expect(parseT2hubPassenger({ id: 7, email: "a@b.c", status: "otp_required" })?.otpRequired).toBe(false);
  });
  test("negative/otp signal is login.status only", () => {
    expect(t2hubConnectNegative({ id: 7, login: { status: "failed" } })).toBe(true);
    expect(t2hubConnectNegative({ message: "disconnected" })).toBe(false);
    expect(t2hubOtpSentSignal({ id: 7, login: { status: "otp_required" } })).toBe(true);
    expect(t2hubOtpSentSignal({ message: "OTP sent" })).toBe(false);
  });
  test("exact payloads, no aliases", () => {
    expect(t2hubPassengerPayload("A@B.C", "pw123456")).toEqual({ email: "a@b.c", password: "pw123456" });
    expect(t2hubOtpPayload("123456")).toEqual({ code: "123456" });
    expect(t2hubTokenPayloadVariants("tok")[0]).toEqual({ svp_token: "tok" });
    expect(t2hubValidationFailure(422, { message: "email required" })).toBe(true);
    expect(t2hubValidationFailure(422, { message: "captcha required" })).toBe(false);
  });
  test("connect no body + poll login.status", () => {
    expect(actions).toContain('t2hubPassengerPath(passenger.id, "connect")');
    expect(actions).toContain("t2hubPollPassenger(config, passenger)");
    expect(actions).toContain('passenger.loginStatus === "failed"');
    expect(actions).toContain("Login start confirm hoi nai");
    expect(actions).not.toContain("t2hubConnectPayloadVariants");
  });
  test("exact search payload", () => {
    expect(t2hubSearchPayload({ categoryId: 159, city: "Dhaka", date: "2026-12-28" }))
      .toEqual({ category_id: 159, city: "Dhaka", exam_date: "2026-12-28" });
    expect(actions).toContain('"/searches"');
    expect(actions).toContain("t2hubSearchStatus(searchR.data)");
  });
  test("old VEO system stays; upstream only underneath login/session", () => {
    expect(actions).toContain("Old VEO system stays");
    expect(actions).toContain('if (cred.provider !== "t2hub" || !cred.externalPassengerId) return null;');
    expect(actions).toContain("async function t2hubAccountStatus");
    expect(app).toContain("Qiwa Login — SVP");
    expect(app).toContain('"Send OTP via Qiwa"');
    expect(app).not.toContain("Auto connect (Yopmail)");
    expect(app).not.toContain("autoConnect");
    expect(app).not.toContain("Sign in via t2hub API");
    expect(app).not.toContain("t2hub API Login — SVP");
    expect(app).toContain("Connected — Booking live data load hobe");
    expect(app).not.toContain("SVP token diye connect");
  });
});

describe("t2hub booking strict proof + exact centre", () => {
  test("confirmed status alone is not paid proof", () => {
    expect(t2hubStrictPaidProof({ reservation_id: 123, status: "confirmed" }, "123"))
      .toEqual({ paid: false, credit: false });
    expect(t2hubStrictPaidProof({ reservation_id: 123, paid: true }, "123").paid).toBe(true);
    expect(t2hubStrictPaidProof({ reservation_id: 999, paid: true }, "123").paid).toBe(false);
    expect(t2hubStrictPaidProof({ reservation_id: 123, credit_applied: true }, "123").credit).toBe(true);
    expect(t2hubStrictPaidProof({ reservation_id: 123, ticket: { id: 5, reservation_id: 123, status: "active" } }, "123").paid).toBe(true);
    expect(t2hubStrictPaidProof({ reservation_id: 123, ticket: { id: 5, reservation_id: 999 } }, "123").paid).toBe(false);
  });
  test("order parse + exact centre", () => {
    const o = parseT2hubBookingOrder({ data: { order_id: "o1", reservation_id: 123,
      centre_name: "Bangladesh German TTC", city: "Dhaka", exam_date: "2026-12-28",
      exam_time: "10:00", paid: true, amount: 11200 } });
    expect(o.reservationId).toBe("123");
    expect(o.paidProof).toBe(true);
    expect(t2hubCentreExact("Bangladesh German TTC", "bangladesh  german ttc")).toBe(true);
    expect(t2hubCentreExact("Bangladesh German TTC", "Arkan Al-Taameer")).toBe(false);
    expect(t2hubCentreExact("German TTC", null)).toBe(false);
  });
  test("exact prepare payloads by type", () => {
    expect(t2hubPreparePayload({
      passengerId: "7", sessionToken: "sess", type: "appointment", occupationId: "2151",
    })).toEqual({ passenger_id: 7, session_token: "sess", type: "appointment", occupation_id: 2151 });
    expect(t2hubPreparePayload({
      passengerId: "7", sessionToken: "sess", type: "appointment_payment", occupationId: "2151",
    })).toEqual({ passenger_id: 7, session_token: "sess", type: "appointment_payment", occupation_id: 2151 });
    expect(t2hubPreparePayload({
      passengerId: "7", sessionToken: "sess", type: "reschedule", reservationId: "123",
    })).toEqual({ passenger_id: 7, session_token: "sess", type: "reschedule", reservation_id: 123 });
    // Postman exact types only: appointment/appointment_payment/reschedule.
    expect(actions).toContain('credits ?? 0) > 0 ? "appointment" : "appointment_payment"');
    expect(actions).toContain("{ prepare_token: prepareToken }");
    expect(actions).toContain("{ idempotencyKey: prepareToken }");
    expect(actions).toContain("t2hubRequireConnectedPassenger");
    expect(actions).toContain("t2hubPollBookingOrder");
  });
  test("cards: paid only strict, ticket/cert only has_ticket/has_certificate", () => {
    const cards = parseT2hubBookingCards({ bookings: [
      { reservation_id: 1, status: "confirmed", centre_name: "A" },
      { reservation_id: 2, paid: true, centre_name: "B", result: "passed", has_ticket: true, has_certificate: true },
      { reservation_id: 3, paid: true, centre_name: "C", result: "failed", has_ticket: false, has_certificate: false },
      // Paid/completed/passed alone never opens a download button:
      // the exact passenger-bookings flags decide.
      { reservation_id: 4, status: "completed", paid: true, centre_name: "D", result: "passed" },
      { reservation_id: 5, status: "cancelled", centre_name: "E", has_ticket: true, has_certificate: true },
      // order_id is never a reservation id for ticket/certificate.
      { order_id: "ord-9", status: "reserved", centre_name: "F", has_ticket: true },
    ] });
    expect(cards[0]?.paid).toBe(false);
    expect(cards[0]?.ticketAvailable).toBe(false);
    expect(cards[1]?.ticketAvailable).toBe(true);
    expect(cards[1]?.certificateAvailable).toBe(true);
    expect(cards[2]?.ticketAvailable).toBe(false);
    expect(cards[2]?.certificateAvailable).toBe(false);
    expect(cards[3]?.ticketAvailable).toBe(false);
    expect(cards[3]?.certificateAvailable).toBe(false);
    expect(cards[4]?.ticketAvailable).toBe(false);
    expect(cards[4]?.certificateAvailable).toBe(false);
    // No reservation_id -> no card at all (order_id never used).
    expect(cards).toHaveLength(5);
    expect(cards.some((c) => c.testCenter === "F")).toBe(false);
  });
  test("exact ticket/certificate endpoint + charge flow shapes", () => {
    expect(t2hubPdfPath("7", "123", "ticket", false))
      .toBe("/passengers/7/bookings/123/ticket");
    expect(t2hubPdfPath("7", "123", "ticket", true))
      .toBe("/passengers/7/bookings/123/ticket?accept_charge=1");
    expect(t2hubPdfPath("7", "123", "certificate", false))
      .toBe("/passengers/7/bookings/123/certificate");
    expect(parseT2hubChargeRequired(402, {
      error: { code: "charge_required", price: 150, sub_agent_price: 120 },
    })).toEqual({ price: 150, subAgentPrice: 120 });
    // Code decides, not status alone; other codes never charge.
    expect(parseT2hubChargeRequired(200, { error: { code: "charge_required" } }))
      .toEqual({ price: null, subAgentPrice: null });
    expect(parseT2hubChargeRequired(404, { error: { code: "not_found" } })).toBeNull();
    expect(t2hubPdfFailureMessage(404, { error: { code: "not_available" } }, "ticket")).toContain("available na");
    expect(t2hubPdfFailureMessage(402, { error: { code: "insufficient_balance" } }, "certificate")).toContain("balance kom");
    // Wiring: exact endpoint via imported client, has_ticket gate
    // from live passenger bookings first, charge never auto-accepted.
    expect(actions).toContain("t2hubPdfPath(passengerId, reservationId, kind, acceptCharge)");
    expect(actions).toContain('kind === "ticket" && !card.ticketAvailable');
    expect(actions).toContain('kind === "certificate" && !card.certificateAvailable');
    expect(actions).toContain("chargeRequired");
    expect(actions).toContain('"ticket", args.acceptCharge === true');
    expect(actions).toContain("if (charge && !acceptCharge)");
    expect(app).toContain("Confirm charge + Download");
    expect(app).toContain("downloadPdf(pdfCharge.kind, pdfCharge.reservationId, true)");
    const routes = readFileSync(new URL("../src/agent-api-routes.ts", import.meta.url), "utf8");
    expect(routes).toContain('acceptCharge: q.get("accept_charge") === "1"');
    expect(routes).toContain('code: "charge_required"');
    expect(routes).toContain('"x-charged"');
  });
});

describe("t2hub account/quota/pdf", () => {
  test("account parse", () => {
    const a = parseT2hubAccount({ data: { balance: 5000, searches: { left: 42, quota: 60 }, search_count: 0 } });
    expect(a).toMatchObject({ balance: 5000, searchesLeft: 42, searchQuota: 60 });
  });
  test("pdf base64 validated", () => {
    const pdf = Buffer.from("%PDF-1.4 test").toString("base64");
    expect(t2hubPdfBase64({ pdf_base64: pdf })).toBe(pdf);
    expect(t2hubPdfBase64({ pdf_base64: Buffer.from("nope").toString("base64") })).toBe("");
  });
});

describe("exact Postman passenger/booking/order shapes", () => {
  test("passenger passport/credits/until", () => {
    const future = new Date(Date.now() + 3600_000).toISOString();
    const past = new Date(Date.now() - 3600_000).toISOString();
    const p = parseT2hubPassenger({ id: 7, email: "a@b.c", name: "Cand", passport: "x1234567", credits: 2, login: { status: "connected", until: future } });
    expect(p?.passportNo).toBe("X1234567");
    expect(p?.credits).toBe(2);
    expect(p?.connected).toBe(true);
    expect(parseT2hubPassenger({ id: 7, login: { status: "connected", until: past } })?.connected).toBe(false);
    const docs = parseT2hubPassenger({ id: 8, email: "a@b.c", passport_image_url: "https://img.example/pass.jpg", personal_photo_url: "https://img.example/photo.jpg", login: { status: "connected", until: future } });
    expect(docs?.passportUrl).toContain("pass.jpg");
    expect(docs?.photoUrl).toContain("photo.jpg");
  });
  test("reserved booking card center/has_ticket/can_* visible", () => {
    const cards = parseT2hubBookingCards({ passenger_id: 7, credits: 1, bookings: [{
      reservation_id: 123, status: "reserved", occupation_id: 2151, occupation_key: "933301", occupation: "Load and unload workers",
      center: "Example TTC", city: "Dhaka", exam_date: "2026-12-28", exam_time: "10:00",
      result: "pending", choice_work: false, can_reschedule: true, can_cancel: true,
      has_ticket: true, has_certificate: false,
    }] });
    expect(cards[0]).toMatchObject({ bookingNo: "123", occupationCode: "933301", testCenter: "Example TTC", visible: true, ticketAvailable: true, canReschedule: true, canCancel: true, certificateAvailable: false });
  });
  test("order completed charged proof; awaiting/needs_review not proof", () => {
    const done = parseT2hubBookingOrder({ order_id: "o1", status: "completed", type: "appointment", charge: { status: "charged" }, booking: { reservation_id: 123, status: "reserved", center: "Example TTC", city: "Dhaka", exam_date: "2026-12-28", exam_time: "10:00" } });
    expect(done.paidProof).toBe(true);
    expect(done.centreName).toBe("Example TTC");
    const wait = parseT2hubBookingOrder({ order_id: "o2", status: "awaiting_payment", type: "appointment_payment", charge: { status: "on_hold" }, booking: null, payment: { checkout_id: "chk", script_url: "https://pay.example/widget.js", integrity: "sha384-x", brands: "VISA MASTER", pay_before: "2026-12-28T10:00:00+06:00" } });
    expect(wait.paidProof).toBe(false);
    expect(wait.paymentScriptUrl).toContain("widget.js");
    expect(wait.paymentBrands).toBe("VISA MASTER");
    const review = parseT2hubBookingOrder({ order_id: "o3", status: "needs_review", charge: { status: "on_hold" }, booking: { reservation_id: 124, center: "Example TTC" } });
    expect(review.paidProof).toBe(false);
  });
  test("awaiting_payment blank reservation keeps exact order/checkout", () => {
    const wait = parseT2hubBookingOrder({
      order_id: "ord-1", status: "awaiting_payment", type: "appointment_payment",
      price: 400, charge: { status: "on_hold", amount: 400 }, booking: null,
      payment: { payment_id: 9, amount: 85, currency: "SAR", checkout_id: "chk-1",
        script_url: "https://pay.example/widget.js", brands: "VISA MASTER" },
      error: null,
    });
    expect(wait).toMatchObject({
      orderId: "ord-1", reservationId: "", status: "awaiting_payment",
      checkoutId: "chk-1", amount: 400, paidProof: false,
    });
    const done = parseT2hubBookingOrder({
      order_id: "ord-1", status: "completed", type: "appointment_payment",
      price: 400, charge: { status: "charged", amount: 400 },
      booking: { reservation_id: 123, status: "reserved", center: "Example TTC",
        city: "Dhaka", exam_date: "2026-12-28", exam_time: "10:00" },
      payment: null, error: null,
    });
    const merged = mergeT2hubBookingOrder(wait, done);
    expect(merged).toMatchObject({
      orderId: "ord-1", reservationId: "123", status: "completed",
      checkoutId: "chk-1", centreName: "Example TTC", paidProof: true,
    });
    // Booking Info code comes from occupations occupation_key by
    // occupation_id, never hard-coded null.
    expect(actions).toContain("occupationKeyById.get(c.occupationId)");
    expect(actions).not.toContain("occupationCode: null");
    expect(actions).not.toContain("Live booking t2hub API theke");
  });
  test("booking_in_progress is booking, not candidate login", () => {
    const msg = t2hubBookingFailureMessage(
      { status: 409, data: { error: { code: "booking_in_progress", message: "x" } } },
      "booking",
    );
    expect(msg).toContain("Booking ekhono cholche");
    expect(msg).not.toContain("Candidate login");
    expect(t2hubOrderErrorId({ error: { code: "already_ordered", order_id: "ord-9" } }))
      .toBe("ord-9");
    // Payment init/status identity is local row + order_id;
    // reservation blank awaiting_payment is not Booking not found.
    expect(actions).toContain("t2hubOrderIdFromRow(booking)");
    expect(actions).toContain("Booking processing cholche — payment page ekhono ready na");
    expect(app).not.toContain("Booked on Qiwa — reservation");
    expect(app).not.toContain("Qiwa listed no exam languages");
  });
  test("account searches limit", () => {
    const a = parseT2hubAccount({ agent: { id: 1, name: "Agent" }, balance: 5000, searches: { limit: 60, used: 18, left: 42, per_day: false, reset_price: 100 } });
    expect(a).toMatchObject({ balance: 5000, searchesLeft: 42, searchQuota: 60, searchesUsed: 18, searchResetPrice: 100, searchPerDay: false, name: "Agent" });
    const reset = parseT2hubAccount({ searches: { limit: 30, used: 0, left: 30, per_day: false, reset_price: null } });
    expect(reset).toMatchObject({ searchesLeft: 30, searchQuota: 30, searchesUsed: 0, searchResetPrice: null });
  });
});

describe("upstream-first wiring", () => {
  test("booking/reschedule/ticket/cert/info/credits/payment branches", () => {
    for (const needle of [
      "t2hubUpstreamBook(db, user, cred, upstreamReserve",
      "upstreamInfo", "upstreamTicket", "upstreamCert", "upstreamCancel",
      "upstreamCredits", "upstreamResched", "upstreamConfirm",
      "upstreamCredit", "upstreamPay", "upstreamStatus", "upstreamLocalTicket",
      '"/bookings/prepare"', '"/bookings"', '"/searches/reset"',
      "t2hubSystemStatus", "search count sesh",
    ]) expect(actions).toContain(needle);
  });
  test("balance gate before upstream book, charge only proven", () => {
    expect(actions).toContain("assertBookingBalance(db, user, sel.flow)");
    // Gate + connected passenger parallel, both before prepare.
    expect(actions.indexOf("assertBookingBalance(db, user, sel.flow)"))
      .toBeLessThan(actions.indexOf('"/bookings/prepare"'));
    expect(actions).toContain("const proven = Boolean(order.reservationId && (order.paidProof || order.creditProof)");
  });
  test("booking-ready via upstream, client status shown", () => {
    expect(actions).toContain('r.provider === "t2hub" && Boolean(r.externalPassengerId)');
    expect(app).toContain("t2hubSystemStatus");
    expect(app).toContain("Search count left");
    expect(app).not.toContain("VEO booking token nai");
  });
  test("admin search reset exact Postman endpoint only, no VEO price/balance gate", () => {
    expect(actions).toContain("adminResetT2hubSearches");
    // Slice the admin reset action so the separate VEO Agent API
    // reset (agentApiResetSearches, still price/balance gated for
    // agents) cannot mask a gate creeping back into the admin path.
    const adminReset = actions.slice(
      actions.indexOf("adminResetT2hubSearches: defineAction({"),
      actions.indexOf("// ---------- Admin overview", actions.indexOf("adminResetT2hubSearches: defineAction({")),
    );
    expect(adminReset).toContain('t2hubCallApi(state.config, "POST", "/searches/reset")');
    expect(adminReset).not.toContain("assertServiceBalance");
    expect(adminReset).not.toContain("chargeServiceBalance");
    expect(adminReset).not.toContain("reset-search-count");
    expect(adminReset).not.toContain("searchResetPrice === null");
    expect(adminReset).not.toContain("searchesLeft > 0");
    // Status response no longer carries the VEO reset gate fields.
    expect(actions).not.toContain("resetServicePrice");
    expect(actions).not.toContain("resetServiceEnabled");
    expect(actions).not.toContain("veoBalance");
    expect(app).toContain("adminResetT2hubSearches");
    expect(app).toContain("Search Reset");
    expect(app).not.toContain("resetServiceEnabled");
    expect(app).not.toContain("veoBalance");
    expect(app).not.toContain("VEO deduction:");
    expect(app).not.toContain("Reset Search Count service disabled");
    // In-app confirm modal, never a native dialog / silently disabled
    // button: click always opens the modal with blocker or confirm,
    // and a failed action keeps the modal open with the exact error.
    expect(app).toContain("resetConfirmOpen");
    expect(app).toContain("setResetConfirmOpen(true)");
    expect(app).toContain("Confirm Reset");
    expect(app).toContain("resetBlocker");
    expect(app).not.toContain("Search reset korba?\\n");
    expect(app).toContain("t2hub reset price");
    expect(app).toContain("VEO balance theke kata hobe na");
    // Reset failures use plain reasons the browser sanitizer keeps,
    // not the login-worded credential message it genericizes.
    expect(actions).toContain("t2hubSearchResetFailureMessage(r)");
    expect(actions).toContain("reset_not_possible");
    expect(actions).toContain("t2hub balance kom");
  });
});

describe("Exam Booking t2hub Seat search data (not old loaded/credit)", () => {
  test("occupation/city/date/session data gate is config-enabled, not passenger-linked", () => {
    expect(actions).toContain("async function t2hubExamDataUpstream");
    // Every candidate gets live data when config enabled; broken
    // enabled config fails plainly, never old placeholder fallback.
    expect(actions).toContain("if (!state.enabled) return null;");
    expect(actions).toContain("if (!state.config) throw new Error(state.error);");
    for (const needle of [
      "const upstreamOcc = await t2hubExamDataUpstream(ctx, cred);",
      "const upstreamCity = await t2hubExamDataUpstream(ctx, cred);",
      "const upstreamCenters = await t2hubExamDataUpstream(ctx, cred);",
      "const upstreamDates = await t2hubExamDataUpstream(ctx, cred);",
      "const upstreamSess = await t2hubExamDataUpstream(ctx, cred);",
      "const upstreamOwn = await t2hubExamDataUpstream(ctx, cred);",
      "const upstreamLang = await t2hubExamDataUpstream(ctx, langCred);",
    ]) expect(actions).toContain(needle);
    // T2Hub seat-search mode does not suppress admin-loaded rows.
    // A selected T2Hub passenger credential is rejected by live
    // loaded-slot verification until it has an active own Qiwa account.
    expect(actions).not.toContain("loaded session show hobe na");
    expect(actions).toContain("cred.provider !== \"qiwa\"");
    expect(app).toContain("enabled: credentialId !== null && occupation !== null");
    expect(app).not.toContain("occupations.isSuccess && !upstreamBookingData");
    // Live pair validation before any search count is spent.
    expect(actions).toContain("await t2hubValidateExamSelection(config, args);");
    expect(actions).toContain("live pair e nai");
    // Exact rows only: centre + token + exact date + time + seats
    // (0 kept), placeholders dropped; exhausted count refuses at
    // POST /searches itself (no account pre-check round-trip).
    expect(actions).toContain("r.centreName && r.sessionToken && r.date === date");
    expect(actions).toContain("r.startTime && r.seats !== null");
    expect(actions).toContain("search_limit_reached when count is exhausted");
    // Unlinked candidate Reserve stops for Sign in; a live Seat
    // search session never goes down the old Qiwa reserve path.
    expect(actions).toContain("if (!upstreamReserve && selection.sessionToken)");
    // Client: no periodic re-search / seat re-check spending count,
    // exact seats badge, charge confirm before ticket charge.
    expect(app).toContain("upstreamBookingData && credentialId !== null");
    expect(app).toContain('"Live centre"');
  });
});

describe("exact reschedule order proof", () => {
  test("processing reschedule with original has_ticket is not proven", () => {
    const processing = parseT2hubBookingOrder({
      order_id: "ord-r1", status: "processing", type: "reschedule",
      charge: { status: "on_hold" },
      booking: { reservation_id: 123, status: "reserved", has_ticket: true,
        center: "Example TTC", city: "Dhaka",
        exam_date: "2026-12-28", exam_time: "10:00" },
    });
    expect(processing).toMatchObject({
      orderId: "ord-r1", reservationId: "123", type: "reschedule",
      paidProof: false, creditProof: false,
    });
    const review = parseT2hubBookingOrder({
      order_id: "ord-r1", status: "needs_review", type: "reschedule",
      charge: { status: "on_hold" },
      booking: { reservation_id: 123, has_ticket: true },
    });
    expect(review.paidProof).toBe(false);
    const done = parseT2hubBookingOrder({
      order_id: "ord-r1", status: "completed", type: "reschedule",
      charge: { status: "charged" },
      booking: { reservation_id: 123, status: "reserved", has_ticket: true,
        center: "Example TTC", city: "Dhaka",
        exam_date: "2026-12-28", exam_time: "10:00" },
    });
    expect(done).toMatchObject({ paidProof: true, creditProof: true });
    const failed = parseT2hubBookingOrder({
      order_id: "ord-r1", status: "failed", type: "reschedule",
      charge: { status: "refunded" },
      booking: { reservation_id: 123, has_ticket: true },
      error: { code: "cannot_reschedule", message: "No." },
    });
    expect(failed.paidProof).toBe(false);
    expect(failed.errorCode).toBe("cannot_reschedule");
  });
});
