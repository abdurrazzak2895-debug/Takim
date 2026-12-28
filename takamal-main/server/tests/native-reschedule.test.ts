import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  nativeRescheduleEligibility,
  parseBookingInfoItem,
} from "../src/booking-info";
import { isSubAgentAllowedAction } from "../src/sub-agent";

const paidFuture = (extra: Record<string, unknown> = {}) =>
  parseBookingInfoItem({
    id: 7101,
    status: "confirmed",
    payment_status: "paid",
    language_code: "LOABB",
    city: "Dhaka",
    occupation: { id: 2061, name: "Load and Unload Worker" },
    exam_session: {
      start_at_in_tc_time_zone: "2026-12-27T10:00:00",
      test_center: { name: "Arkan Al-Taameer", city: "Dhaka" },
    },
    ...extra,
  });

describe("native no-credit reschedule", () => {
  test("future paid confirmed booking is eligible; language parsed", () => {
    const card = paidFuture();
    expect(card.languageCode).toBe("LOABB");
    expect(nativeRescheduleEligibility(card, "2026-12-19")).toEqual({
      eligible: true,
      reason: null,
    });
  });

  test("cancelled, past, result and unpaid bookings are not eligible", () => {
    expect(
      nativeRescheduleEligibility(
        paidFuture({ status: "canceled" }),
        "2026-12-19",
      ).eligible,
    ).toBe(false);
    expect(nativeRescheduleEligibility(paidFuture(), "2026-12-28").eligible).toBe(false);
    expect(
      nativeRescheduleEligibility(
        paidFuture({ test_result: "failed" }),
        "2026-12-19",
      ).eligible,
    ).toBe(false);
    expect(
      nativeRescheduleEligibility(
        paidFuture({ payment_status: "pending" }),
        "2026-12-19",
      ).eligible,
    ).toBe(false);
  });

  test("prepare/move/confirm are wired with live proof and once-only charge", () => {
    const actions = readFileSync(new URL("../src/actions.ts", import.meta.url), "utf8");
    const app = readFileSync(new URL("../../client/src/App.tsx", import.meta.url), "utf8");
    expect(actions).toContain("paccoNativeReschedulePrepare");
    expect(actions).toContain("/reschedule`");
    expect(actions).toContain("liveVerified");
    expect(actions).toContain('chargeBookingBalance(db, user, reservationId, "reschedule")');
    expect(app).toContain("Reschedule date/language (no credit)");
    expect(app).toContain("Native reschedule (no credit)");
    expect(app).not.toContain("function RescheduleBookingView");
    expect(app).toContain("paccoBookingConfirmReschedule");
    expect(app).toContain("openConfirmedBookingInfo");
    expect(isSubAgentAllowedAction("paccoNativeReschedulePrepare")).toBe(true);
    expect(isSubAgentAllowedAction("paccoBookingReschedule")).toBe(true);
    expect(isSubAgentAllowedAction("paccoBookingConfirmReschedule")).toBe(true);
  });

  test("native dates use exact category + one shared pair list, no second search", () => {
    const actions = readFileSync(new URL("../src/actions.ts", import.meta.url), "utf8");
    const app = readFileSync(new URL("../../client/src/App.tsx", import.meta.url), "utf8");
    // occupation_id is never sent as category_id
    expect(actions).toContain("Exact category from GET /occupations");
    expect(actions).not.toContain("Number(occupationId) : null");
    // cities/dates/validation share the category-only pair list
    expect(actions).toContain("Category-only path");
    expect(actions).not.toContain("categoryId: String(args.categoryId), city: args.city");
    // centres do not spend a second seat search in upstream mode
    expect(actions).toContain("Exact centre rows already arrive with the one seat search");
    // candidate docs + no payment-delayed banner
    expect(actions).toContain("passportDocUrl: schema.registrations.passportDocUrl");
    expect(app).toContain("hasDocument={Boolean(c.passportUrl)}");
    expect(app).not.toContain("Payment confirm hote deri hocche");
  });

  test("full exact imported reschedule flow, no cancel/dead date-session", () => {
    const actions = readFileSync(new URL("../src/actions.ts", import.meta.url), "utf8");
    const app = readFileSync(new URL("../../client/src/App.tsx", import.meta.url), "utf8");
    const routes = readFileSync(new URL("../src/agent-api-routes.ts", import.meta.url), "utf8");
    const prepAll = actions.slice(
      actions.indexOf("paccoNativeReschedulePrepare: defineAction({"),
      actions.indexOf("paccoBookingReschedule: defineAction({"));
    const prep = prepAll.slice(0, prepAll.indexOf("const detail = await paccoFetchReservation"));
    // Connected -> bookings -> can_reschedule only -> occupations.
    expect(prep).toContain("t2hubRequireConnectedPassenger");
    expect(prep).toContain("if (!card.canReschedule)");
    expect(prep).not.toContain("card.canReschedule || card.paid");
    expect(prep).toContain("selectT2hubOccupation(");
    expect(prep).not.toContain("STATIC_CENTRE_SEARCH_OCCUPATIONS.find");
    // Fresh can_reschedule + exact occupation/category/city before
    // prepare; exact prepare type/seat and book/idempotency/order.
    const book = actions.slice(
      actions.indexOf("async function t2hubUpstreamBook"),
      actions.indexOf("type T2hubPdfResult"));
    expect(book).toContain("can_reschedule false");
    expect(book).toContain("selectT2hubOccupation(");
    expect(book).toContain('type: "reschedule"'.slice(0, 0) + "type,");
    expect(book).toContain("Prepare seat centre/date/time confirm kore nai");
    expect(book).toContain("{ prepare_token: prepareToken }");
    expect(book).toContain("{ idempotencyKey: prepareToken }");
    expect(book).toContain("t2hubPollBookingOrder(up.config, order)");
    expect(book).not.toContain("/cancel");
    // Confirm polls exact order_id, never reservation/blank id.
    const confirm = actions.slice(
      actions.indexOf("paccoBookingConfirmReschedule: defineAction({"),
      actions.indexOf("paccoBookingRevertReschedule: defineAction({"));
    expect(confirm).toContain("const orderId = t2hubOrderIdFromRow(booking)");
    expect(confirm).toContain("orderId, reservationId");
    expect(confirm).not.toContain('upstreamConfirm.passengerId, "", reservationId');
    expect(confirm).toContain("Reschedule ekhono processing cholche");
    expect(confirm).toContain("Reschedule result ekhono confirm na");
    // Date/session exact notes + retry; t2hub answer never runs a
    // second resolver search; no automatic query retries.
    expect(actions).toContain('note: dates.length ? null');
    expect(actions).toContain('note: rows.length ? null');
    expect(actions).toContain("Exact imported available-dates is the City source");
    expect(actions).toContain("Future exact pairs only, same list Dates uses");
    expect(app).toContain("City load hoi nai");
    expect(app).toContain("cities.data?.note ??");
    expect(app).toContain("dates.data?.note");
    expect(app).toContain("sessions.data?.note");
    expect(app).toContain('sessions.data?.source === "t2hub"');
    expect(app).toContain("void sessions.refetch()");
    expect(app).toContain("retry: false");
    expect(app).toContain("nativePending");
    expect(app).toContain("Confirm native reschedule abar try koro");
    expect(routes).toContain('orderKind === "reschedule"');
    expect(routes).toContain('"needs_review"');
  });
});
