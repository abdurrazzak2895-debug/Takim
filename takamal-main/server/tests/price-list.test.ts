import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  PRICE_CATALOGUE,
  filterPriceServices,
  mergePriceServices,
  priceTotal,
} from "../../client/src/priceList";

describe("price list screenshot catalogue", () => {
  test("catalogue items prices badges disabled match screenshots", () => {
    expect(PRICE_CATALOGUE.map((i) => [i.service, i.price, i.badge, i.status])).toEqual([
      ["SVP Reservation", 150, null, "available"],
      ["SVP Registration", 17, null, "available"],
      ["Passport OCR", 3, null, "available"],
      ["SVP Auto Payment", 11200, "Enabled", "available"],
      ["Result Marksheet", 0, "Disabled", "disabled"],
      ["Certificate", 3, null, "available"],
      ["Choice Work", 0, "Free", "available"],
      ["Only AppPayment", 20, null, "available"],
      ["3 Times FailedPay", 0, "Disabled", "disabled"],
      ["Reset Search Count", 100, null, "available"],
      ["Takamol Work", 0, "Disabled", "disabled"],
    ]);
  });

  test("admin DB row overrides catalogue, extra service appended, note toggles status", () => {
    const merged = mergePriceServices([
      { id: 7, service: "svp reservation", price: 120, note: "" },
      { id: 8, service: "Result Marksheet", price: 5, note: "Enabled" },
      { id: 9, service: "Custom Work", price: 50, note: "Disabled" },
    ]);
    expect(merged).toHaveLength(12);
    expect(merged[0]).toMatchObject({ service: "SVP Reservation", price: 120, dbId: 7 });
    expect(merged[4]).toMatchObject({ price: 5, status: "available", badge: "Enabled" });
    expect(merged[11]).toMatchObject({ service: "Custom Work", status: "disabled", badge: "Disabled" });
  });

  test("persisted enabled flag toggles catalogue and custom services", () => {
    const merged = mergePriceServices([
      { id: 11, service: "SVP Reservation", price: 100, note: "", enabled: false },
      { id: 12, service: "Result Marksheet", price: 0, note: "Disabled", enabled: true },
      { id: 13, service: "Certificate", price: 3, note: "Choice Work Free", enabled: false },
    ]);
    expect(merged[0]).toMatchObject({ status: "disabled", badge: "Disabled" });
    expect(merged[4]).toMatchObject({ status: "available", badge: "Enabled" });
    expect(merged[5]).toMatchObject({ status: "disabled", badge: "Disabled" });
    expect(priceTotal(merged, [merged[0].key, merged[4].key])).toBe(0);
  });

  test("search filter and total only count selected available services", () => {
    const services = mergePriceServices([]);
    expect(filterPriceServices(services, "disabled", "").map((s) => s.service)).toEqual([
      "Result Marksheet",
      "3 Times FailedPay",
      "Takamol Work",
    ]);
    expect(filterPriceServices(services, "all", "cert").map((s) => s.service)).toEqual([
      "Certificate",
    ]);
    const keys = services
      .filter((s) => ["SVP Reservation", "Certificate", "Takamol Work"].includes(s.service))
      .map((s) => s.key);
    expect(priceTotal(services, keys)).toBe(153);
  });

  test("wiring hero search filters cards total bar manage kept", () => {
    const app = readFileSync(new URL("../../client/src/App.tsx", import.meta.url), "utf8");
    const view = app.slice(app.indexOf("function PricesView"), app.indexOf("// ---------- tutorial ----------"));
    for (const text of [
      "VEO",
      "Contact Us",
      "Find your service.",
      "See the price.",
      "Search a service, e.g. Certificate",
      "All services",
      "Available",
      "Disabled",
      "+ Add to total",
      "Unavailable",
      "Add a service · Total",
      "Details",
      "Clear",
      "Manage Price List — Add Price Item",
      "Service status",
      "setPriceEnabled",
      '"Enable"',
      '"Disable"',
    ]) {
      expect(view).toContain(text);
    }
  });
});

describe("admin price edit exact save", () => {
  test("duplicate same-service rows show only newest exact price/status", () => {
    const merged = mergePriceServices([
      { id: 20, service: "SVP Reservation", price: 175, note: "Disabled", enabled: true },
      { id: 19, service: "svp-reservation", price: 150, note: "", enabled: true },
      { id: 18, service: "Custom Work", price: 80, note: "", enabled: false },
      { id: 17, service: "custom work", price: 50, note: "", enabled: true },
    ]);
    expect(merged).toHaveLength(12);
    expect(merged[0]).toMatchObject({ price: 175, status: "available", dbId: 20 });
    expect(merged[11]).toMatchObject({ service: "Custom Work", price: 80, status: "disabled" });
  });

  test("card inline price up/down save and exact enable/disable wiring", () => {
    const app = readFileSync(new URL("../../client/src/App.tsx", import.meta.url), "utf8");
    const view = app.slice(app.indexOf("function PriceEditControls"), app.indexOf("// ---------- tutorial ----------"));
    for (const text of [
      "Price edit (BDT)",
      "price komao",
      "price barao",
      "Save Price",
      "saveCardPrice",
      "api.updatePrice",
      "api.addPrice",
      "price save hoiche",
      "enable hoiche",
      "disable hoiche",
      "veo-price-manage-form",
      "scrollIntoView",
      "disabled={editing !== null}",
    ]) {
      expect(view).toContain(text);
    }
  });

  test("server canonical save cleans duplicates and stale id errors", () => {
    const actions = readFileSync(new URL("../src/actions.ts", import.meta.url), "utf8");
    const helper = actions.slice(
      actions.indexOf("function normalizePriceServiceName"),
      actions.indexOf("export const Actions = {"),
    );
    const priceActions = actions.slice(
      actions.indexOf("  addPrice: defineAction({"),
      actions.indexOf("  // ---------- Tutorials", actions.indexOf("  addPrice: defineAction({")),
    );
    expect(helper).toContain("saveCanonicalPrice");
    expect(helper).toContain("duplicateIds");
    expect(helper).toContain("Price item paoa jay nai");
    expect(helper).toContain("canonicalPriceNote");
    expect(priceActions).toContain("saveCanonicalPrice(db, args)");
    expect(priceActions).toContain("existing?.price ?? args.price");
    expect(priceActions).toContain("enabled: args.enabled");
    expect(priceActions).not.toContain(".insert(schema.priceItems)\n        .values({ service: args.service");
  });
});
