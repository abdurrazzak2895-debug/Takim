import { describe, expect, test } from "bun:test";
import {
  T2HUB_POSTMAN_REQUESTS, buildT2hubPostmanRequest,
  matchT2hubPostmanRequest, t2hubPostmanRequest,
} from "../src/t2hub-postman-client";

const base = "https://t2hub.app/api/takamol/agent/v1";
const build = (method: string, path: string, body?: unknown, extra = {}) =>
  buildT2hubPostmanRequest({ baseUrl: base, apiKey: "TESTKEY", method, path, body, ...extra });

describe("imported t2hub Postman collection", () => {
  test("all 35 collection requests imported across folders", () => {
    expect(T2HUB_POSTMAN_REQUESTS.length).toBe(35);
    const folders = [...new Set(T2HUB_POSTMAN_REQUESTS.map((r) => r.folder))];
    expect(folders).toEqual(["Account", "Sub-agents", "Lists", "Seat search", "Passengers and SVP login", "Booking"]);
  });
  test("no example secrets/personal values imported", () => {
    const text = JSON.stringify(T2HUB_POSTMAN_REQUESTS);
    expect(text).not.toContain("TESTKEY");
    expect(text).not.toMatch(/@gmail|@yopmail|@dakbox/);
    expect(text).toContain("{{password}}");
    expect(text).toContain("{{svp_token}}");
  });
  test("lists exact paths", () => {
    expect(t2hubPostmanRequest("lists-occupations")?.path).toBe("/occupations");
    expect(t2hubPostmanRequest("lists-cities-and-dates-with-seats")?.path)
      .toBe("/available-dates?category_id={{category_id}}");
  });
  test("seat search + reset exact: reset sends {} with Content-Type", () => {
    const reset = build("POST", "/searches/reset");
    expect(reset.def?.id).toBe("seat-search-buy-a-new-search-count");
    expect(reset.init.body).toBe("{}");
    expect(reset.init.headers["Content-Type"]).toBe("application/json");
    expect(reset.init.headers.Accept).toBe("application/json");
    expect(reset.init.headers.Authorization).toBe("Bearer TESTKEY");
    const search = build("POST", "/searches", { category_id: 159, city: "Dhaka", exam_date: "2026-12-27" });
    expect(search.def?.id).toBe("seat-search-search-seats");
    expect(JSON.parse(search.init.body!)).toEqual({ category_id: 159, city: "Dhaka", exam_date: "2026-12-27" });
  });
  test("passenger login exact: connect/disconnect/delete send {}", () => {
    for (const p of ["/passengers/51234/connect", "/passengers/51234/disconnect", "/passengers/51234/delete"]) {
      const r = build("POST", p);
      expect(r.init.body).toBe("{}");
      expect(r.init.headers["Content-Type"]).toBe("application/json");
    }
    expect(matchT2hubPostmanRequest("POST", "/passengers/51234/otp")?.body).toEqual({ code: "{{code}}" });
    expect(matchT2hubPostmanRequest("POST", "/passengers/token")?.body)
      .toEqual({ svp_token: "{{svp_token}}", external_ref: "{{external_ref}}" });
  });
  test("booking exact prepare types + idempotency header", () => {
    const bodies = T2HUB_POSTMAN_REQUESTS.filter((r) => r.path === "/bookings/prepare")
      .map((r) => (r.body as { type: string }).type);
    expect(bodies).toEqual(["appointment", "reschedule", "appointment_payment"]);
    const book = build("POST", "/bookings", { prepare_token: "tok" }, { idempotencyKey: "key-12345678" });
    expect(book.init.headers["Idempotency-Key"]).toBe("key-12345678");
    expect(matchT2hubPostmanRequest("GET", "/passengers/1/bookings/2/ticket")?.name).toBe("Ticket PDF");
    expect(matchT2hubPostmanRequest("GET", "/bookings/order-1")?.name).toBe("Result of a booking");
  });
});
