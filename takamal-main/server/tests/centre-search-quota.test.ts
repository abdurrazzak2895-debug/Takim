import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  EXAM_BOOKING_SEARCH_DEDUPE_MS, TAKAMOL_CENTRE_SEARCH_LIMIT,
  centreSearchExhaustedMessage, centreSearchQuotaState,
  centreSearchResetChargeKey, centreSearchUnlimited,
  clampCentreSearchesLeft, examBookingSearchAlreadyCounted,
  examBookingSearchComboKey,
} from "../src/centre-search-quota";
import { t2hubCentreFailureMessage } from "../src/t2hub-centre";
import { isSubAgentAllowedAction } from "../src/sub-agent";

const actions = readFileSync(new URL("../src/actions.ts", import.meta.url), "utf8");
const app = readFileSync(new URL("../../client/src/App.tsx", import.meta.url), "utf8");
const schema = readFileSync(new URL("../src/schema.ts", import.meta.url), "utf8");
const migration = readFileSync(
  new URL("../../drizzle/0036_centre_search_quota.sql", import.meta.url), "utf8");
const paidFirstMigration = readFileSync(
  new URL("../../drizzle/0037_centre_search_paid_first.sql", import.meta.url), "utf8");

describe("Takamol Center VEO search quota", () => {
  test("limit is exactly 20 for agent and sub-agent, admin unlimited", () => {
    expect(TAKAMOL_CENTRE_SEARCH_LIMIT).toBe(20);
    expect(centreSearchUnlimited("admin")).toBe(true);
    expect(centreSearchUnlimited("agent")).toBe(false);
    expect(centreSearchUnlimited("sub_agent")).toBe(false);
    const base = { resetPrice: 100, resetEnabled: true, balance: 500 };
    expect(centreSearchQuotaState({ ...base, role: "admin", searchesLeft: 0 }))
      .toMatchObject({ searchesLeft: null, unlimited: true, searchLimit: 20 });
    expect(centreSearchQuotaState({ ...base, role: "agent", searchesLeft: 7 }))
      .toMatchObject({ searchesLeft: 7, unlimited: false, searchLimit: 20 });
    expect(centreSearchQuotaState({ ...base, role: "sub_agent", searchesLeft: 0 }))
      .toMatchObject({ searchesLeft: 0, unlimited: false });
    expect(clampCentreSearchesLeft(99)).toBe(20);
    expect(clampCentreSearchesLeft(-3)).toBe(0);
    expect(clampCentreSearchesLeft(Number.NaN)).toBe(0);
    // No free initial quota: missing row state is 0, paid reset buys 20.
    expect(centreSearchQuotaState({ ...base, role: "agent", searchesLeft: null }))
      .toMatchObject({ searchesLeft: 0, unlimited: false, searchLimit: 20 });
    expect(centreSearchQuotaState({ ...base, role: "sub_agent", searchesLeft: null }))
      .toMatchObject({ searchesLeft: 0, unlimited: false });
  });

  test("exhausted message shows VEO price only, reset key distinct", () => {
    const msg = centreSearchExhaustedMessage(100);
    expect(msg).toContain("20 ta search");
    expect(msg).toContain("৳100");
    expect(msg).not.toContain("t2hub");
    expect(centreSearchResetChargeKey(5, 1)).toBe("takamol-centre-reset:5:1");
    expect(centreSearchResetChargeKey(5, 1))
      .not.toBe("reset-search-count:5:1");
  });

  test("upstream count never leaks to agent/sub-agent", () => {
    const limit = {
      status: 403,
      data: { error: { code: "search_limit_reached", message: "Search limit reached, 0 left." } },
    };
    for (const step of ["city/date", "seat search", "category list"]) {
      const msg = t2hubCentreFailureMessage(limit, step);
      expect(msg).not.toContain("search count");
      expect(msg).not.toContain("t2hub");
      expect(msg).not.toContain("0 left");
    }
    expect(t2hubCentreFailureMessage(limit, "city/date", { admin: true }))
      .toContain("search count sesh");
    // Centre search/options pass admin flag; search error scrubbed.
    expect(actions).toContain('{ admin: user.role === "admin" }');
    expect(actions).toContain("Live search ekhon available na — kichukkhon pore abar try koro. Loaded data show kora hoi nai.");
  });

  test("wiring: atomic consume, refund on no-search, reset via Price List", () => {
    expect(schema).toContain("centreSearchQuotas");
    expect(migration).toContain("centre_search_quotas");
    expect(migration).toContain("DEFAULT 0");
    expect(migration).not.toContain("DEFAULT 20");
    expect(schema).toContain('searchesLeft: integer("searches_left").notNull().default(0)');
    expect(actions).toContain("userId: user.id, searchesLeft: 0,");
    // Existing unpaid rows lose the free grant; paid rows keep count.
    expect(paidFirstMigration).toContain("SET searches_left = 0");
    expect(paidFirstMigration).toContain("WHERE reset_count = 0");
    // Separate from Agent API quota table.
    expect(actions).toContain("schema.centreSearchQuotas");
    expect(actions).toContain("consumeCentreSearch(db, user)");
    expect(actions).toContain("gte(schema.centreSearchQuotas.searchesLeft, 1)");
    expect(actions).toContain("await refund();");
    expect(actions).toContain("centreSearchReset");
    expect(actions).toContain('assertServiceBalance(db, user, "reset-search-count")');
    expect(actions).toContain("centreSearchResetChargeKey(user.id, nextReset)");
    expect(actions).toContain("searchesLeft: TAKAMOL_CENTRE_SEARCH_LIMIT");
    // Reset only when exhausted; admin no charge.
    expect(actions).toContain("reset lagbe na");
    expect(actions).toContain("Admin search unlimited");
    // Sub-agent may reset own quota from own balance.
    expect(isSubAgentAllowedAction("centreSearchReset")).toBe(true);
    expect(isSubAgentAllowedAction("t2hubCentreSearch")).toBe(true);
  });

  test("client shows left count and balance reset confirm", () => {
    const bar = app.slice(
      app.indexOf("function SearchQuotaBar"),
      app.indexOf("function CentersView"));
    expect(bar).toContain("Search left:");
    expect(bar).toContain("api.centreSearchReset");
    expect(bar).toContain("Confirm Reset");
    expect(bar).toContain("quotaExhausted");
    expect(bar).toContain("ta search niba?");
    expect(bar).not.toContain("kete abar");
    expect(bar).not.toContain("t2hub search count");
    // Admin unlimited renders no bar.
    expect(bar).toContain("if (!quota || quota.unlimited) return null;");
    const finder = app.slice(
      app.indexOf("function CentersView"),
      app.indexOf("// ---------- price list ----------"));
    expect(finder).toContain("<SearchQuotaBar");
    expect(finder).toContain("quotaExhausted");
  });

  test("exam booking date centre load counts same pool, dedupe 90s", () => {
    expect(EXAM_BOOKING_SEARCH_DEDUPE_MS).toBe(90_000);
    const key = examBookingSearchComboKey({
      userId: 7, categoryId: 159, city: " Dhaka ", date: "2026-12-30",
    });
    expect(key).toBe("7|159|dhaka|2026-12-30");
    // Same combo inside cache window counts once; after, counts again.
    expect(examBookingSearchAlreadyCounted(1_000, 1_000 + 89_999)).toBe(true);
    expect(examBookingSearchAlreadyCounted(1_000, 1_000 + 90_000)).toBe(false);
    expect(examBookingSearchAlreadyCounted(undefined, 1_000)).toBe(false);
    // Different date/city/category/user is a new counted search.
    expect(examBookingSearchComboKey({
      userId: 7, categoryId: 159, city: "Dhaka", date: "2026-12-31",
    })).not.toBe(key);
    expect(examBookingSearchComboKey({
      userId: 8, categoryId: 159, city: "Dhaka", date: "2026-12-30",
    })).not.toBe(key);
  });

  test("exam booking wiring: consume, refund on fail, exhausted blocks", () => {
    // Shared helper: atomic consume, refund + stamp clear on throw,
    // exhausted returns reset message without running the search.
    expect(actions).toContain("runExamBookingCentreSearch");
    expect(actions).toContain("examBookingSearchAlreadyCounted(countedAt, Date.now())");
    expect(actions).toContain("await refundCentreSearch(db, user);");
    expect(actions).toContain("message: centreSearchExhaustedMessage(quota.resetPrice),");
    // Only T2Hub search and reschedule consume quota. A Qiwa detail check does not.
    expect(actions.split("runExamBookingCentreSearch(").length - 1)
      .toBe(2);
    expect(actions).toContain("quota: centreSearchQuotaShape.optional(),");
    // Sub-agent can run booking sessions + reset own quota.
    expect(isSubAgentAllowedAction("paccoBookingSessions")).toBe(true);
    expect(isSubAgentAllowedAction("paccoBookingResolveSessions")).toBe(true);
    expect(isSubAgentAllowedAction("centreSearchReset")).toBe(true);
    // Client: Exam Booking shows same bar, reset refetches sessions.
    const booking = app.slice(app.indexOf("function ExamBookingView"));
    expect(booking).toContain("<SearchQuotaBar");
    expect(booking).toContain("sessions.data?.quota");
    expect(booking).toContain("void sessions.refetch();");
  });
});
