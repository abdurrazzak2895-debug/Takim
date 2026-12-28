// Exact t2hub docs parsers for occupations, available date/city
// pairs and seat-search sessions. They never invent a centre, date,
// time or seat count. session_token is retained only in server-side
// selection context and is stripped from browser/API responses.

export type T2hubOccupationMapping = {
  id: string;
  name: string;
  key: string;
  categoryId: string;
  categoryName: string;
};
export type T2hubCentreOption = {
  id: string;
  name: string;
  categoryIds: string[];
  occupations: T2hubOccupationMapping[];
  languages: { code: string; name: string }[];
};
export type T2hubCentreRow = {
  centreName: string;
  city: string;
  address: string;
  date: string;
  startTime: string;
  endTime: string;
  seats: number | null;
  category: string;
  language: string;
  sessionToken: string;
};

type Rec = Record<string, unknown>;

function rec(v: unknown): Rec | null {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Rec)
    : null;
}

function text(v: unknown): string {
  if (typeof v === "string") return v.trim();
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return "";
}

function firstText(row: Rec, keys: string[]): string {
  for (const k of keys) {
    const v = text(row[k]);
    if (v) return v;
  }
  return "";
}

function nestedText(row: Rec, parents: string[], keys: string[]): string {
  for (const p of parents) {
    const child = rec(row[p]);
    if (!child) continue;
    const v = firstText(child, keys);
    if (v) return v;
  }
  return "";
}

function arraysDeep(value: unknown, depth = 0, out: unknown[][] = []): unknown[][] {
  if (depth > 5) return out;
  if (Array.isArray(value)) {
    out.push(value);
    for (const item of value.slice(0, 100)) arraysDeep(item, depth + 1, out);
    return out;
  }
  const r = rec(value);
  if (!r) return out;
  for (const key of [
    "data",
    "result",
    "results",
    "items",
    "rows",
    "occupations",
    "categories",
    "cities",
    "dates",
    "available_dates",
    "availableDates",
    "centers",
    "centres",
    "test_centers",
    "testCenters",
    "sessions",
    "exam_sessions",
    "examSessions",
    "search",
    "searches",
  ]) {
    if (key in r) arraysDeep(r[key], depth + 1, out);
  }
  return out;
}

function allRecords(value: unknown): Rec[] {
  const seen = new Set<unknown>();
  const rows: Rec[] = [];
  for (const arr of arraysDeep(value)) {
    for (const item of arr) {
      const r = rec(item);
      if (r && !seen.has(r)) {
        seen.add(r);
        rows.push(r);
      }
    }
  }
  const root = rec(value);
  if (root) {
    for (const key of ["data", "result", "search", "session", "center", "centre"]) {
      const r = rec(root[key]);
      if (r && !seen.has(r)) rows.push(r);
    }
  }
  return rows;
}

// Exact docs ids are positive integers. Normalize 159 / "159" /
// "0159" / "159.0" to "159"; anything else is not a category_id and
// must never be sent to available-dates/search (an occupation_id or
// a float string there dead-ends City/Date with a validation error).
export function normalizeT2hubId(value: unknown): string {
  if (typeof value === "number") {
    return Number.isInteger(value) && value > 0 ? String(value) : "";
  }
  if (typeof value !== "string") return "";
  const raw = value.trim();
  const m = raw.match(/^0*(\d+)(?:\.0+)?$/);
  if (!m) return "";
  const id = m[1]!.replace(/^0+(?=\d)/, "");
  return id === "0" ? "" : id;
}

export function parseT2hubCategories(value: unknown): T2hubCentreOption[] {
  // Exact docs shape only: { occupations: [{ category_id,
  // occupation_id, name, category_name, occupation_key }] }.
  // Category identity is the exact category_id (docs: use it for
  // available-dates/search; occupation_id is only for prepare).
  // Grouping by category_name merged distinct category_ids under one
  // label and then fanned available-dates out across every merged
  // id, so City/Date could fail or answer for the wrong category.
  // Now occupation rows sharing one category_id collapse to one
  // Category row (110 occupation rows must not become 110
  // categories), same-label categories keep separate exact ids, and
  // every occupation mapping is preserved inside its category.
  const root = rec(value);
  const data = rec(root?.data);
  const lists = [
    root?.occupations,
    data?.occupations,
    Array.isArray(root?.data) ? root.data : null,
    Array.isArray(value) ? value : null,
  ];
  type Group = T2hubCentreOption & {
    labelCounts: Map<string, { name: string; count: number; first: number }>;
  };
  const out = new Map<string, Group>();
  const seenOccupations = new Set<string>();
  let order = 0;
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const row = rec(item);
      if (!row) continue;
      const categoryId = normalizeT2hubId(row.category_id);
      const categoryName = firstText(row, ["category_name"]);
      const occupationName = firstText(row, ["name"]);
      const name = categoryName || occupationName;
      if (!categoryId || !name) continue;
      let group = out.get(categoryId);
      if (!group) {
        group = {
          id: categoryId,
          name,
          categoryIds: [categoryId],
          occupations: [],
          languages: [],
          labelCounts: new Map(),
        };
        out.set(categoryId, group);
      }
      const labelKey = name.toLowerCase().replace(/\s+/g, " ").trim();
      const label = group.labelCounts.get(labelKey);
      if (label) label.count++;
      else group.labelCounts.set(labelKey, { name, count: 1, first: order });
      order++;
      const occupationId = normalizeT2hubId(row.occupation_id);
      const occupationKey = text(row.occupation_key);
      if (occupationId || occupationName) {
        const dedupeKey = [categoryId, occupationId, occupationName.toLowerCase()].join("\u0000");
        if (!seenOccupations.has(dedupeKey)) {
          seenOccupations.add(dedupeKey);
          group.occupations.push({
            id: occupationId,
            name: occupationName || name,
            key: occupationKey,
            categoryId,
            categoryName: name,
          });
        }
      }
      const items = Array.isArray(row.languages) ? row.languages : [];
      for (const langItem of items) {
        const o = rec(langItem);
        const code = o ? firstText(o, ["code", "language_code"]) : text(langItem);
        const langName = o ? firstText(o, ["name", "language_name"]) || code : code;
        if (code && langName && !group.languages.some((l) => l.code === code)) {
          group.languages.push({ code, name: langName });
        }
      }
    }
    // The exact occupations list is authoritative; do not also walk
    // nested copies/other arrays, which reintroduced duplicate rows.
    if (list.length) break;
  }
  const groups: T2hubCentreOption[] = [];
  for (const group of out.values()) {
    // Label = the category_name most rows for this category_id
    // carry (a stray differing label must not hide e.g. Load and
    // unload workers); ties prefer a label that is also an
    // occupation name in the group, then first seen.
    const occupationNames = new Set(
      group.occupations.map((o) => o.name.toLowerCase()),
    );
    const labels = [...group.labelCounts.values()].sort((a, b) =>
      b.count - a.count ||
      Number(occupationNames.has(b.name.toLowerCase())) -
        Number(occupationNames.has(a.name.toLowerCase())) ||
      a.first - b.first);
    group.name = labels[0]?.name ?? group.name;
    for (const occupation of group.occupations) {
      occupation.categoryName = group.name;
    }
    group.occupations.sort((a, b) => a.name.localeCompare(b.name));
    const { labelCounts: _labelCounts, ...clean } = group;
    groups.push(clean);
  }
  return groups.sort((a, b) =>
    a.name.localeCompare(b.name) || Number(a.id) - Number(b.id));
}

// Resolve the operator's Category selection to one exact group.
// Exact id+name wins, then exact id, then name: the old
// `id matches OR name matches` first-hit could pick a different
// category sharing the label (or the id) and load City/Date for
// the wrong category_id.
export function selectT2hubCategory(
  groups: T2hubCentreOption[],
  categoryId?: string,
  categoryName?: string,
): T2hubCentreOption | undefined {
  const id = normalizeT2hubId(categoryId ?? "");
  const name = (categoryName ?? "").trim().toLowerCase();
  if (id && name) {
    const exact = groups.find((c) =>
      c.id === id && c.name.toLowerCase() === name);
    if (exact) return exact;
  }
  if (id) {
    const byId = groups.find((c) => c.id === id);
    if (byId) return byId;
  }
  if (name) return groups.find((c) => c.name.toLowerCase() === name);
  return undefined;
}

// Resolve one booking occupation to its exact category. Exact
// occupation_id wins; name is only a fallback when the booking row
// carries no id, and only when that name is unique. The old
// id-OR-name first hit could return another occupation/category
// sharing the label and load dates/sessions for the wrong category.
export function selectT2hubOccupation(
  groups: T2hubCentreOption[],
  occupationId?: string | null,
  occupationName?: string | null,
): T2hubOccupationMapping | undefined {
  const occupations = groups.flatMap((g) => g.occupations);
  const id = normalizeT2hubId(occupationId ?? "");
  if (id) return occupations.find((o) => o.id === id);
  const name = (occupationName ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!name) return undefined;
  const matches = occupations.filter((o) =>
    o.name.trim().toLowerCase().replace(/\s+/g, " ") === name);
  return matches.length === 1 ? matches[0] : undefined;
}

// Plain operator message for a failed centre-options/search call.
// The login-worded failure text (candidate credential / config key
// wording) was stripped by the browser sanitizer into the generic
// "The request could not be completed", hiding the real reason —
// e.g. available-dates answering search_limit_reached (403) looked
// like a broken page with empty City/Date. These messages carry the
// exact upstream error code's meaning and pass the sanitizer as-is.
export function t2hubCentreFailureMessage(
  r: { status: number; data: unknown },
  step: string,
  opts: { admin?: boolean } = {},
): string {
  const root = rec(r.data);
  const error = rec(root?.error);
  const code = text(error?.code) || text(root?.code);
  const retryAfter = Number(error?.retry_after ?? root?.retry_after);
  const isSession = /seat search|session/i.test(step);
  const isOccupation = /occupation|category/i.test(step);
  const missing = isSession
    ? "Session load hoi nai, reschedule/booking hoi nai."
    : isOccupation
      ? "Occupation load hoi nai."
      : "City/Date load hoi nai, loaded data show kora hoi nai.";
  if (code === "search_limit_reached" || /search limit|search count/i.test(text(error?.message))) {
    // Upstream count/quota is admin-only knowledge: agents and
    // sub-agents only ever see their own VEO search limit.
    return opts.admin
      ? `t2hub search count sesh — Admin Agent API theke search reset koro. ${missing}`
      : `Live search ekhon available na — kichukkhon pore abar try koro. ${missing}`;
  }
  if (code === "svp_unavailable" || r.status === 503) {
    return `t2hub live service ekhon answer dicche na — kichukkhon pore abar try koro. ${missing}`;
  }
  if (code === "rate_limited" || r.status === 429) {
    return Number.isFinite(retryAfter) && retryAfter > 0
      ? `t2hub rate limit — ${Math.ceil(retryAfter)} second pore abar try koro. ${missing}`
      : `t2hub rate limit — kichukkhon wait kore abar try koro. ${missing}`;
  }
  if (["invalid_key", "ip_not_allowed", "api_disabled", "agent_only"].includes(code) ||
      r.status === 401) {
    return opts.admin
      ? `t2hub live data config Admin Panel → Agent API theke check koro. ${missing}`
      : `Live data ekhon available na — kichukkhon pore abar try koro. ${missing}`;
  }
  if (code === "date_not_available") {
    return "Selected City + Exam Date live pair e nai — Category/City/Date live dropdown theke abar select koro. Search count use hoi nai.";
  }
  const said = text(error?.message) || text(root?.message) ||
    (typeof root?.error === "string" ? root.error : "");
  const clean = said
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, "")
    .replace(/\b(password|otp|secret|authorization|bearer)\b[^,.]*/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
  if (!opts.admin && /search (limit|count|quota)|searches left/i.test(clean)) {
    return `Live search ekhon available na — kichukkhon pore abar try koro. ${missing}`;
  }
  if (code === "invalid_request" || r.status === 422) {
    return clean
      ? `t2hub ${step} request accept kore nai: ${clean} Live dropdown theke abar select koro. ${missing}`
      : `t2hub request accept kore nai — live dropdown theke abar select koro. ${missing}`;
  }
  if (r.status === 0) {
    return `t2hub live service reach kora jay nai — Admin Panel → Agent API config check kore abar try koro. ${missing}`;
  }
  if (r.status >= 500) {
    return `t2hub live service error (${r.status}) — kichukkhon pore abar try koro. ${missing}`;
  }
  return clean
    ? `t2hub ${step} hoi nai: ${clean}`
    : `t2hub ${step} hoi nai (${r.status || "no answer"}) — abar select kore try koro. ${missing}`;
}

const CITY_FIELD_KEYS = new Set([
  "city",
  "cityname",
  "citynameen",
  "cityen",
  "examcity",
  "searchcity",
  "locationcity",
  "testcentercity",
  "testcentrecity",
  "centercity",
  "centrecity",
  "venuecity",
]);

const CITY_CONTAINER_KEYS = new Set([
  "cities",
  "availablecities",
  "citylist",
  "examcities",
  "searchcities",
  "testcentercities",
  "testcentrecities",
  "centercities",
  "centrecities",
]);

const CITY_MAP_KEYS = new Set([
  "availabledates",
  "datesbycity",
  "citydates",
  "citieswithdates",
  "dates",
  "availability",
  "available",
]);

const NON_CITY_LABELS = new Set([
  "available",
  "availability",
  "category",
  "categories",
  "centre",
  "centres",
  "center",
  "centers",
  "city",
  "cities",
  "data",
  "date",
  "dates",
  "error",
  "exam",
  "failed",
  "false",
  "message",
  "name",
  "occupation",
  "occupations",
  "result",
  "results",
  "seats",
  "session",
  "sessions",
  "status",
  "success",
  "available dates",
  "test center",
  "test centre",
  "true",
]);

function normalizedKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function cityCandidate(raw: unknown): string {
  if (typeof raw !== "string") return "";
  let city = raw.trim().replace(/\s+/g, " ");
  if (!city || city.length > 80) return "";
  // Some APIs return slugs (cox_bazar / coxs-bazar). Keep a readable
  // label for the select; the live search still validates the city.
  if (/^[a-z]+(?:[_-][a-z]+)+$/.test(city)) {
    city = city
      .split(/[_-]+/)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ");
  }
  if (
    /\d/.test(city) ||
    /[@/\\]|https?:/i.test(city) ||
    !/^[\p{L}][\p{L} .'-]*$/u.test(city) ||
    city.split(" ").length > 5 ||
    NON_CITY_LABELS.has(city.toLowerCase())
  ) {
    return "";
  }
  return city;
}

function cityFromValue(value: unknown): string {
  const direct = cityCandidate(value);
  if (direct) return direct;
  const row = rec(value);
  if (!row) return "";
  for (const [key, child] of Object.entries(row)) {
    const normalized = normalizedKey(key);
    if (
      CITY_FIELD_KEYS.has(normalized) ||
      ["name", "title", "label", "value"].includes(normalized)
    ) {
      const city = cityCandidate(child) || cityFromValue(child);
      if (city) return city;
    }
  }
  return "";
}

function looksLikeAvailability(value: unknown, depth = 0): boolean {
  if (depth > 3) return false;
  if (typeof value === "string") return /\d{4}-\d{2}-\d{2}/.test(value);
  if (Array.isArray(value)) {
    return value.slice(0, 100).some((item) => looksLikeAvailability(item, depth + 1));
  }
  const row = rec(value);
  if (!row) return false;
  return Object.entries(row).some(([key, child]) => {
    const normalized = normalizedKey(key);
    return (
      /^(date|dates|examdate|availabledates|availableseats|seats|seatsavailable|remainingseats)$/.test(normalized) ||
      /^\d{4}-\d{2}-\d{2}$/.test(key) ||
      looksLikeAvailability(child, depth + 1)
    );
  });
}

function collectT2hubCities(
  value: unknown,
  opts: { allowNamedDateRows: boolean },
): string[] {
  const out = new Map<string, string>();
  const seen = new Set<unknown>();
  const add = (raw: unknown) => {
    const city = cityCandidate(raw);
    if (city) out.set(city.toLowerCase(), city);
  };
  const addValue = (raw: unknown) => add(cityFromValue(raw));

  const walk = (node: unknown, depth: number, parentKey = "") => {
    if (depth > 8 || node === null || node === undefined) return;
    if (Array.isArray(node)) {
      if (seen.has(node)) return;
      seen.add(node);
      const parent = normalizedKey(parentKey);
      for (const item of node.slice(0, 500)) {
        if (CITY_CONTAINER_KEYS.has(parent) || CITY_FIELD_KEYS.has(parent)) {
          addValue(item);
        }
        walk(item, depth + 1, parentKey);
      }
      return;
    }
    const row = rec(node);
    if (!row || seen.has(row)) return;
    seen.add(row);

    const keys = Object.keys(row).map(normalizedKey);
    const hasDateOrSeats = keys.some((key) =>
      [
        "date",
        "dates",
        "examdate",
        "availabledates",
        "availableseats",
        "seats",
        "seatsavailable",
        "remainingseats",
      ].includes(key),
    );
    const hasCategory = keys.some((key) =>
      ["category", "categoryid", "categoryname", "occupation", "occupationid", "occupationname"].includes(key),
    );
    const hasCentreShape = keys.some((key) =>
      ["address", "centername", "centrename", "testcenter", "testcentre", "starttime", "endtime", "time"].includes(key),
    );
    if (opts.allowNamedDateRows && hasDateOrSeats && !hasCategory && !hasCentreShape) {
      addValue(row.name ?? row.title ?? row.label);
    }

    for (const [key, child] of Object.entries(row)) {
      const normalized = normalizedKey(key);
      if (CITY_FIELD_KEYS.has(normalized)) {
        if (Array.isArray(child)) child.forEach(addValue);
        else addValue(child);
      }
      if (CITY_CONTAINER_KEYS.has(normalized)) {
        if (Array.isArray(child)) child.forEach(addValue);
        else {
          const map = rec(child);
          if (map) Object.keys(map).forEach(add);
          else addValue(child);
        }
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(key) && Array.isArray(child)) {
        child.forEach(addValue);
      }
      if (CITY_MAP_KEYS.has(normalized)) {
        const map = rec(child);
        if (map) {
          for (const [mapKey, mapValue] of Object.entries(map)) {
            if (/^\d{4}-\d{2}-\d{2}$/.test(mapKey)) {
              // { "2026-12-22": ["Dhaka", "Sylhet"] }
              if (Array.isArray(mapValue)) mapValue.forEach(addValue);
              else addValue(mapValue);
            } else if (looksLikeAvailability(mapValue)) {
              // { Dhaka: ["2026-12-22"], Sylhet: { dates: [...] } }
              add(mapKey);
            }
          }
        }
      }
      // A city-keyed map can also be the response root/data object
      // itself: { data: { Dhaka: [...dates], Sylhet: [...] } }.
      if (
        ["data", "result", "results"].includes(normalizedKey(parentKey)) &&
        !CITY_MAP_KEYS.has(normalized) &&
        !CITY_CONTAINER_KEYS.has(normalized) &&
        looksLikeAvailability(child)
      ) {
        add(key);
      }
      walk(child, depth + 1, key);
    }
  };

  walk(value, 0);
  return [...out.values()].sort((a, b) => a.localeCompare(b));
}

export function parseT2hubCities(value: unknown): string[] {
  return collectT2hubCities(value, { allowNamedDateRows: true });
}

export type T2hubCitySource =
  | "available-dates"
  | "occupations"
  | "bangladesh-fallback"
  | "none";

// Cities come only from complete live date/city pairs for the
// selected category. No occupations/static Bangladesh fallback.
export function resolveT2hubCities(args: {
  availableDates: unknown;
  occupations?: unknown;
  liveCategoryCount: number;
}): { cities: string[]; source: T2hubCitySource } {
  const cities = [...new Set(
    parseT2hubAvailableDatePairs(args.availableDates).map((p) => p.city),
  )].sort((a, b) => a.localeCompare(b));
  return cities.length
    ? { cities, source: "available-dates" }
    : { cities: [], source: "none" };
}

function validDateOnly(raw: unknown): string {
  // Upstream date shapes seen across SVP/t2hub-style APIs: ISO,
  // YYYY/MM/DD, DD-MM-YYYY, DD/MM/YYYY, "22 Dec 2026", epoch s/ms.
  // Normalize all to YYYY-MM-DD; never invent a date.
  let date = "";
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    const ms = raw > 1e12 ? raw : raw > 1e9 ? raw * 1000 : 0;
    if (!ms) return "";
    const parsed = new Date(ms);
    if (Number.isNaN(parsed.getTime())) return "";
    date = parsed.toISOString().slice(0, 10);
  } else if (typeof raw === "string") {
    const s = raw.trim();
    let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ].*)?$/);
    if (m) {
      date = `${m[1]}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}`;
    } else if ((m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[T ].*)?$/))) {
      // Day-first (Bangladesh convention): 22-12-2026.
      date = `${m[3]}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
    } else if (
      (m = s.match(
        /^(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{4})$/i,
      ))
    ) {
      const month =
        "jan feb mar apr may jun jul aug sep oct nov dec"
          .split(" ")
          .indexOf(m[2]!.slice(0, 3).toLowerCase()) + 1;
      date = `${m[3]}-${String(month).padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
    } else {
      return "";
    }
  } else {
    return "";
  }
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === date
    ? date
    : "";
}

// Exact docs query: GET /available-dates?category_id=...[&city=...].
// Without a category there is no live pair list to request.
export function t2hubAvailableDatesPaths(args: {
  categoryId?: string;
  categoryName?: string;
  city?: string;
}): string[] {
  const categoryId = normalizeT2hubId(args.categoryId ?? "");
  if (!categoryId) return [];
  const q = new URLSearchParams({ category_id: categoryId });
  const city = (args.city ?? "").trim();
  if (city) q.set("city", city);
  return [`/available-dates?${q.toString()}`];
}

export interface T2hubAvailableDatePair { date: string; city: string }

// Exact docs response: dates: [{ date, city }]. Only complete live
// pairs are returned; a date without its city (or vice versa) is not
// a selectable option and is never completed from a static list.
export function parseT2hubAvailableDatePairs(
  value: unknown,
  opts: { city?: string; today?: string } = {},
): T2hubAvailableDatePair[] {
  const root = rec(value);
  const data = rec(root?.data);
  const lists = [root?.dates, data?.dates, Array.isArray(value) ? value : null,
    Array.isArray(root?.data) ? root.data : null];
  const wanted = (opts.city ?? "").trim().toLowerCase();
  const out = new Map<string, T2hubAvailableDatePair>();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const row = rec(item);
      if (!row) continue;
      const date = validDateOnly(row.date);
      const city = cityCandidate(row.city);
      if (!date || !city) continue;
      if (opts.today && date < opts.today) continue;
      if (wanted && city.toLowerCase() !== wanted) continue;
      out.set(`${date}\u0000${city.toLowerCase()}`, { date, city });
    }
  }
  return [...out.values()].sort(
    (a, b) => a.date.localeCompare(b.date) || a.city.localeCompare(b.city),
  );
}

// Live Exam Date options are the exact date/city pairs above.
export function parseT2hubDates(
  value: unknown,
  opts: { city?: string; today?: string } = {},
): string[] {
  return [...new Set(parseT2hubAvailableDatePairs(value, opts).map((p) => p.date))].sort();
}

function dateOnly(raw: string): string {
  const m = raw.match(/\d{4}-\d{2}-\d{2}/);
  return m ? m[0] : "";
}

function timeOnly(raw: string): string {
  const iso = raw.match(/T(\d{2}):(\d{2})/);
  if (iso) return `${iso[1]}:${iso[2]}`;
  const m = raw.match(/\b(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?\b/i);
  if (!m) return "";
  let h = Number(m[1]);
  const suffix = (m[3] ?? "").toLowerCase();
  if (suffix === "pm" && h < 12) h += 12;
  if (suffix === "am" && h === 12) h = 0;
  if (h > 23) return "";
  return `${String(h).padStart(2, "0")}:${m[2]}`;
}

function seats(row: Rec): number | null {
  for (const key of [
    "available_seats",
    "availableSeats",
    "seats_available",
    "seatsAvailable",
    "remaining_seats",
    "remainingSeats",
    "seat_available",
    "available",
    "seats",
    "seat_count",
    "seatCount",
  ]) {
    const v = row[key];
    const n =
      typeof v === "number"
        ? v
        : typeof v === "string" && /^-?\d+$/.test(v.trim())
          ? Number(v)
          : NaN;
    if (Number.isFinite(n) && n >= 0) return Math.floor(n);
  }
  return null;
}

export function parseT2hubCentreRows(
  value: unknown,
  fallback: { category?: string; city?: string } = {},
): T2hubCentreRow[] {
  const out = new Map<string, T2hubCentreRow>();
  for (const row of allRecords(value)) {
    const centreName =
      firstText(row, [
        "center",
        "centre",
        "center_short_name",
        "center_name",
        "centre_name",
        "centerName",
        "centreName",
        "test_center_name",
        "testCentreName",
        "exam_center",
        "exam_centre",
        "venue",
        "venue_name",
      ]) ||
      nestedText(
        row,
        ["test_center", "testCenter", "center", "centre", "venue", "location"],
        ["name", "title", "center_name", "centre_name"],
      ) ||
      // A bare name counts only when the same row also carries a date
      // or time, so occupation/category list rows are not centres.
      (firstText(row, ["date", "exam_date", "start_time", "startTime", "time"])
        ? firstText(row, ["name", "title"])
        : "");
    if (!centreName) continue;
    const date = dateOnly(
      firstText(row, [
        "exam_date",
        "examDate",
        "date",
        "session_date",
        "sessionDate",
        "start_at",
        "startAt",
        "starts_at",
        "start_time",
        "startTime",
      ]),
    );
    const startTime = timeOnly(
      firstText(row, [
        "exam_time",
        "start_time",
        "startTime",
        "starts_at",
        "start_at",
        "startAt",
        "time",
        "session_time",
        "sessionTime",
      ]),
    );
    const endTime = timeOnly(
      firstText(row, ["end_time", "endTime", "ends_at", "end_at", "endAt"]),
    );
    const city =
      firstText(row, [
        "city",
        "city_name",
        "cityName",
        "center_city",
        "centre_city",
        "test_center_city",
      ]) ||
      nestedText(
        row,
        ["test_center", "testCenter", "center", "centre", "location", "city"],
        ["city", "city_name", "cityName", "name"],
      ) ||
      fallback.city ||
      "";
    const address =
      firstText(row, ["address", "center_address", "centre_address", "location"]) ||
      nestedText(
        row,
        ["test_center", "testCenter", "center", "centre", "location"],
        ["address", "full_address", "location"],
      );
    const category =
      firstText(row, [
        "category_name",
        "categoryName",
        "occupation_name",
        "occupationName",
        "category",
        "occupation",
      ]) ||
      nestedText(row, ["category", "occupation"], ["name", "title"]) ||
      fallback.category ||
      "";
    const language =
      firstText(row, ["language", "language_name", "exam_language"]) ||
      nestedText(row, ["language"], ["name", "title", "code"]);
    const parsed: T2hubCentreRow = {
      centreName,
      city,
      address,
      date,
      startTime,
      endTime,
      seats: seats(row),
      category,
      language,
      sessionToken: text(row.session_token),
    };
    const key = [
      parsed.sessionToken,
      centreName.toLowerCase(),
      city.toLowerCase(),
      date,
      startTime,
      category.toLowerCase(),
    ].join("\u0000");
    const existing = out.get(key);
    if (!existing || (existing.seats === null && parsed.seats !== null)) {
      out.set(key, parsed);
    }
  }
  return [...out.values()].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.startTime.localeCompare(b.startTime) ||
      a.centreName.localeCompare(b.centreName),
  );
}

export function t2hubSearchId(value: unknown): string {
  const root = rec(value);
  if (!root) return "";
  const direct = firstText(root, ["search_id", "searchId", "id"]);
  if (direct) return direct;
  for (const key of ["data", "result", "search"]) {
    const child = rec(root[key]);
    if (!child) continue;
    const id = firstText(child, ["search_id", "searchId", "id"]) || t2hubSearchId(child);
    if (id) return id;
  }
  return "";
}

export function t2hubSearchStatus(value: unknown): string {
  const root = rec(value);
  const search = rec(root?.search) ?? rec(root?.data) ?? root;
  return text(search?.status).toLowerCase();
}
