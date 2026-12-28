import { describe, expect, test } from "bun:test";
import { parseSessionCsv } from "../src/session-import";
import { buildAdminLoadedSessionList, buildLoadedExamSessions } from "../src/session-load";

const csv = `\uFEFFcentre,city,occupationId,categoryId,date,time,seats,updatedAt
"Arkan Al-Taameer for professional classification - Dhaka","Dhaka","2351","234","2026-12-24","04:00","27","1797848700237"
"Old","Dhaka","2351","234","2026-12-01","04:00","1","1"
"Bad","Dhaka","x","234","2026-12-24","04:00","1","1"
`;

describe("session csv import", () => {
  test("parses, skips past, reports bad rows", () => {
    const r = parseSessionCsv(csv, "2026-12-22");
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]!.time).toBe("04:00");
    expect(r.rows[0]!.seats).toBe(27);
    expect(r.skippedPast).toBe(1);
    expect(r.errors).toHaveLength(1);
  });
  test("accepts all 34 rows in the supplied schedule", async () => {
    const file = Bun.file(new URL("../../schedule (1).csv", import.meta.url));
    const result = parseSessionCsv(await file.text(), "2026-12-22");
    expect(result.rows).toHaveLength(34);
    expect(result.errors).toEqual([]);
    expect(result.skippedPast).toBe(0);
  });
  test("admin deduplicates matching imports and groups identical official slots", () => {
    const row = parseSessionCsv(csv, "2026-12-22").rows[0]!;
    const stored = {
      id: 1, session: row.key, testCenterName: row.centre, occupationId: row.occupationId,
      categoryId: row.categoryId, city: row.city, searchCity: row.city, date: row.date,
      time: row.time, language: null, availableSeats: row.seats, seatsUpdatedAt: row.updatedAt,
      source: "admin_centre_store", updatedAt: row.updatedAt,
    };
    const now = Date.parse("2026-12-22T20:00:00Z");
    const out = buildLoadedExamSessions([stored], {
      occupationId: "2351", categoryId: 234, city: "Dhaka", date: "2026-12-24", languageCode: "bn",
    }, now, "2026-12-22");
    expect(out).toHaveLength(1);
    expect(out[0]!.centreName).toContain("Arkan");
    expect(out[0]!.imported).toBe(true);
    expect(out[0]!.availableSeats).toBeNull();

    const official = { ...stored, id: 2, session: "123456", availableSeats: 8,
      time: "04:00 AM - 06:00 AM", language: "bn" };
    const admin = buildAdminLoadedSessionList([stored, official], now, "2026-12-22");
    expect(admin).toHaveLength(1);
    expect(admin[0]).toMatchObject({
      centreName: "Arkan Al-Taameer for professional classification - Dhaka",
      imported: false, savedSeats: 8,
    });

    const distinct = buildAdminLoadedSessionList([
      stored, official, { ...official, id: 3, session: "123457" },
      { ...official, id: 4, searchCity: "Gazipur" },
    ], now, "2026-12-22");
    expect(distinct).toHaveLength(1);
    expect(distinct.every((session) => !session.imported)).toBe(true);

    const missingOfficialCount = buildAdminLoadedSessionList(
      [stored, { ...official, availableSeats: null }], now, "2026-12-22");
    expect(missingOfficialCount[0]).toMatchObject({
      imported: false, availableSeats: null, savedSeats: 27, savedSeatsAt: 1797848700237,
    });
  });
});
