// Admin Session Load CSV import (2026-12-22).
//
// Header: centre,city,occupationId,categoryId,date,time,seats,updatedAt
// (the export format of the loaded-session list). A CSV row carries no
// Qiwa session id, so each row is saved in exam_sessions under a stable
// VEO key derived from occupation, category, city, date, time and centre
// (source=admin_centre_store). Such a row is never sent to Qiwa: the
// agent still live-verifies exact centre + time before Reserve Preview,
// exactly like every other loaded row, and live seat refresh ignores it.

export const IMPORTED_SESSION_PREFIX = "import:";
export const SESSION_CSV_MAX_BYTES = 512_000;
export const SESSION_CSV_MAX_ROWS = 2_000;

export type ImportedSessionRow = {
  centre: string;
  city: string;
  occupationId: string;
  categoryId: number;
  date: string;
  time: string;
  seats: number | null;
  updatedAt: number | null;
  key: string;
};

export type SessionCsvResult = {
  rows: ImportedSessionRow[];
  errors: string[];
  skippedPast: number;
};

/** RFC-4180-ish CSV: quoted fields, "" escapes, CRLF/LF, BOM. */
function parseCsvRecords(text: string): string[][] | null {
  const src = text.replace(/^\uFEFF/, "");
  const out: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((v) => v.trim() !== "")) out.push(row);
      row = [];
    } else field += c;
  }
  if (quoted) return null;
  row.push(field);
  if (row.some((v) => v.trim() !== "")) out.push(row);
  return out;
}

export function importedSessionKey(r: {
  occupationId: string; categoryId: number; city: string;
  date: string; time: string; centre: string;
}): string {
  const n = (v: string) => v.trim().toLowerCase().replace(/\s+/g, " ");
  return IMPORTED_SESSION_PREFIX + JSON.stringify([
    r.occupationId.trim(), r.categoryId, n(r.city), r.date, r.time, n(r.centre),
  ]);
}

const HEADERS = ["centre", "city", "occupationid", "categoryid", "date", "time", "seats", "updatedat"];

export function parseSessionCsv(text: string, today: string): SessionCsvResult {
  const records = parseCsvRecords(text);
  const errors: string[] = [];
  const rows: ImportedSessionRow[] = [];
  let skippedPast = 0;
  if (!records) return { rows, errors: ["CSV e ekta quoted field shesh hoy nai."], skippedPast };
  if (records.length > SESSION_CSV_MAX_ROWS + 1) {
    return { rows, errors: [`Ek file e maximum ${SESSION_CSV_MAX_ROWS} session upload kora jabe.`], skippedPast };
  }
  if (records.length < 2) return { rows, errors: ["CSV e kono session row nai."], skippedPast };
  const header = records[0]!.map((h) => h.trim().toLowerCase());
  const idx: Record<string, number> = {};
  for (const h of HEADERS.slice(0, 6)) {
    const at = header.indexOf(h);
    if (at < 0) return { rows, errors: [`CSV header e "${h}" column nai. Header: centre,city,occupationId,categoryId,date,time,seats,updatedAt`], skippedPast };
    idx[h] = at;
  }
  idx.seats = header.indexOf("seats");
  idx.updatedat = header.indexOf("updatedat");
  const seen = new Set<string>();
  records.slice(1).forEach((rec, i) => {
    const line = i + 2;
    const get = (h: string) => (idx[h]! >= 0 ? (rec[idx[h]!] ?? "").trim() : "");
    const centre = get("centre");
    const city = get("city");
    const occupationId = get("occupationid");
    const category = get("categoryid");
    const categoryId = Number(category);
    const date = get("date");
    const day = new Date(`${date}T00:00:00Z`);
    const m = get("time").match(/^(\d{1,2}):(\d{2})$/);
    if (rec.length !== header.length || !centre || centre.length > 250 || !city || city.length > 100 ||
        !/^\d{1,50}$/.test(occupationId) || !/^\d+$/.test(category) || !Number.isSafeInteger(categoryId) || categoryId <= 0 ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date ||
        !m || Number(m[1]) > 23 || Number(m[2]) > 59) {
      errors.push(`Line ${line}: centre/city/occupationId/categoryId/date/time thik na.`);
      return;
    }
    if (date < today) { skippedPast++; return; }
    const time = `${m[1]!.padStart(2, "0")}:${m[2]}`;
    const seatsRaw = get("seats");
    const seats = /^\d+$/.test(seatsRaw) && Number.isSafeInteger(Number(seatsRaw)) ? Number(seatsRaw) : null;
    const upRaw = get("updatedat");
    const updatedAt = /^\d{13}$/.test(upRaw) && Number(upRaw) <= Date.now() ? Number(upRaw) : null;
    const key = importedSessionKey({ occupationId, categoryId, city, date, time, centre });
    if (seen.has(key)) return;
    seen.add(key);
    rows.push({ centre, city, occupationId, categoryId, date, time, seats, updatedAt, key });
  });
  return { rows, errors, skippedPast };
}
