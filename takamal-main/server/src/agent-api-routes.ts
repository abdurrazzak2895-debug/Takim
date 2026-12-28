// VEO own Agent API REST routes (/api/takamol/agent/v1/*).
//
// Every booking/search/passenger/registration operation delegates to
// the same action handlers as the dashboard, through a short-lived
// internal session for the key owner. That keeps one implementation
// of balance/price gates, centre-exact verification, strict
// paid/credit proof, native/credit reschedule and backend hiding —
// the API can never confirm a booking the dashboard would not.

import { and, desc, eq, gte, sql } from "drizzle-orm";
import { Actions } from "./actions";
import * as schema from "./schema";
import type { AppDb } from "./db";
import type { Ctx } from "./sdk";
import {
  AGENT_API_BASE,
  AGENT_API_DEFAULT_SEARCHES,
  AGENT_API_DOCS_PATH,
  agentApiDocs,
  agentApiDocsHtml,
  agentApiScopeFor,
  hashAgentApiKey,
  isAgentApiKeyShape,
  newAgentApiId,
  normalizeAgentApiScopes,
  sanitizeAgentApiValue,
} from "./agent-api";
import {
  browserSecurityHeaders,
  capBrowserArrays,
  sanitizeBrowserError,
  sanitizeBrowserNotes,
} from "./browser-response";
import { isSubAgentAllowedAction } from "./sub-agent";
import { resolveBookingPrice } from "./booking-balance";
import { SERVICE_DEFINITIONS, resolveServicePrice } from "./service-balance";
import { STATIC_CENTRE_SEARCH_OCCUPATIONS } from "./centre-search";

type UserRow = typeof schema.users.$inferSelect;

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function json(data: unknown, status = 200): Response {
  return Response.json(sanitizeAgentApiValue(data), {
    status,
    headers: browserSecurityHeaders(),
  });
}

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

interface ApiActor {
  keyId: number;
  owner: UserRow;
  user: UserRow; // effective user (owner or own sub-agent)
  scopes: string[];
}

async function authenticate(
  db: AppDb,
  req: Request,
  method: string,
  path: string,
): Promise<ApiActor> {
  const header = req.headers.get("authorization") ?? "";
  const key = header.replace(/^Bearer\s+/i, "").trim();
  if (!key || !isAgentApiKeyShape(key)) {
    throw new ApiError(401, "Send your VEO API key as Authorization: Bearer <key>.");
  }
  const hash = await hashAgentApiKey(key);
  const row = (await db.select().from(schema.agentApiKeys)
    .where(eq(schema.agentApiKeys.keyHash, hash)).limit(1))[0];
  if (!row || row.status !== "active") {
    throw new ApiError(401, "API key is not active. Ask the admin for a new key.");
  }
  if (row.expiresAt && row.expiresAt < Date.now()) {
    throw new ApiError(401, "API key expired. Ask the admin for a new key.");
  }
  const owner = (await db.select().from(schema.users)
    .where(eq(schema.users.id, row.userId)).limit(1))[0];
  if (!owner) throw new ApiError(401, "API key account not found.");
  if (owner.status === "suspended") {
    throw new ApiError(403, "This account is suspended. Contact the admin.");
  }
  const scopes = normalizeAgentApiScopes(row.scopes);
  const needed = agentApiScopeFor(method, path);
  if (!scopes.includes(needed)) {
    throw new ApiError(403, `This API key has no ${needed} scope.`);
  }
  let user = owner;
  const subHeader = req.headers.get("x-sub-agent")?.trim();
  if (subHeader) {
    const subId = Number(subHeader);
    if (!Number.isInteger(subId) || subId <= 0) {
      throw new ApiError(400, "X-Sub-Agent must be a sub-agent id.");
    }
    if (owner.role === "sub_agent") {
      if (subId !== owner.id) throw new ApiError(403, "Sub-agent key cannot scope to another account.");
    } else {
      const sub = (await db.select().from(schema.users)
        .where(and(
          eq(schema.users.id, subId),
          eq(schema.users.role, "sub_agent"),
          eq(schema.users.parentAgentId, owner.id),
        )).limit(1))[0];
      if (!sub) throw new ApiError(403, "That sub-agent is not under this account.");
      if (sub.status === "suspended") throw new ApiError(403, "That sub-agent is suspended.");
      user = sub;
    }
  }
  await db.update(schema.agentApiKeys)
    .set({ lastUsedAt: Date.now() })
    .where(eq(schema.agentApiKeys.id, row.id));
  return { keyId: row.id, owner, user, scopes };
}

// Delegate to a dashboard action as the effective user. The internal
// session token exists only for this call and is deleted after.
async function callAction<T = Record<string, unknown>>(
  db: AppDb,
  baseCtx: Ctx,
  actor: ApiActor,
  name: string,
  args: Record<string, unknown>,
): Promise<T> {
  if (actor.user.role === "sub_agent" && !isSubAgentAllowedAction(name)) {
    throw new ApiError(403, "Sub agent accounts can only use Takamol Center, Exam Booking and SVP Registration.");
  }
  const def = (Actions as Record<string, {
    request: { parse: (a: unknown) => unknown };
    response: { parse: (a: unknown) => unknown };
    handler: (ctx: Ctx, args: never) => Promise<unknown>;
  }>)[name];
  if (!def) throw new ApiError(500, "Request failed. Try again.");
  const token = `api_${randomHex(24)}`;
  await db.insert(schema.sessions).values({ token, userId: actor.user.id });
  try {
    const parsed = def.request.parse({ ...args, token });
    const raw = await def.handler(baseCtx, parsed as never);
    return sanitizeBrowserNotes(capBrowserArrays(def.response.parse(raw))) as T;
  } finally {
    await db.delete(schema.sessions).where(eq(schema.sessions.token, token));
  }
}

async function readBody(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (!text.trim()) return {};
  if (text.length > 4_000_000) throw new ApiError(413, "Request body too large.");
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new ApiError(400, "JSON object body required.");
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(400, "Body must be valid JSON.");
  }
}

function pick(body: Record<string, unknown>, ...names: string[]): unknown {
  for (const n of names) if (body[n] !== undefined) return body[n];
  return undefined;
}
function asInt(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v) : (v as number);
  return Number.isInteger(n) ? n : null;
}
function asStr(v: unknown): string {
  return typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim();
}
function requireInt(body: Record<string, unknown>, ...names: string[]): number {
  const n = asInt(pick(body, ...names));
  if (n === null || n <= 0) throw new ApiError(400, `${names[0]} is required.`);
  return n;
}
function requireStr(body: Record<string, unknown>, ...names: string[]): string {
  const s = asStr(pick(body, ...names));
  if (!s) throw new ApiError(400, `${names[0]} is required.`);
  return s;
}

async function ensureQuota(db: AppDb, userId: number): Promise<number> {
  const row = (await db.select().from(schema.agentApiSearchQuotas)
    .where(eq(schema.agentApiSearchQuotas.userId, userId)).limit(1))[0];
  if (row) return row.searchesLeft;
  await db.insert(schema.agentApiSearchQuotas).values({
    userId, searchesLeft: AGENT_API_DEFAULT_SEARCHES, resetCount: 0,
    updatedAt: new Date(),
  }).onConflictDoNothing();
  return AGENT_API_DEFAULT_SEARCHES;
}

async function prices(db: AppDb) {
  const rows = await db.select().from(schema.priceItems)
    .orderBy(desc(schema.priceItems.id));
  const booking = resolveBookingPrice(rows);
  const services = [
    { service: "SVP Reservation", price: booking.price, enabled: booking.enabled },
    ...Object.keys(SERVICE_DEFINITIONS).map((key) => {
      const p = resolveServicePrice(key as keyof typeof SERVICE_DEFINITIONS, rows);
      return { service: p.service, price: p.price, enabled: p.enabled };
    }),
  ];
  return services;
}

function passengerPublic(r: typeof schema.qiwaCredentials.$inferSelect) {
  const tokenExpired = Boolean(r.token) && r.tokenExpiresAt !== null && r.tokenExpiresAt.getTime() < Date.now();
  const bookingReady = Boolean(r.token) && !tokenExpired && r.status === "Active";
  const upstreamConnected = r.provider === "t2hub" && Boolean(r.externalPassengerId) && r.status === "Active";
  return {
    id: r.id, email: r.email, name: r.name, passport_no: r.passportNo,
    phone: r.phone,
    status: bookingReady || upstreamConnected ? "Active" : "Expired",
    provider: r.provider === "t2hub" ? "t2hub" : "qiwa",
    booking_ready: bookingReady || upstreamConnected,
    login: { status: bookingReady || upstreamConnected ? "connected" : "failed" },
    login_status: bookingReady || upstreamConnected ? "connected" : "failed",
    last_login_at: r.lastLoginAt ? r.lastLoginAt.toISOString() : null,
    created_at: r.createdAt.toISOString(),
  };
}

async function ownPassenger(db: AppDb, userId: number, id: number) {
  const row = (await db.select().from(schema.qiwaCredentials)
    .where(and(eq(schema.qiwaCredentials.id, id), eq(schema.qiwaCredentials.userId, userId)))
    .limit(1))[0];
  if (!row) throw new ApiError(404, "Passenger not found.");
  return row;
}

function sessionPublic(s: Record<string, unknown>) {
  return {
    selection_ref: s.selectionRef ?? s.selection_ref ?? null,
    session_token: s.selectionRef ?? s.selection_ref ?? s.session_token ?? null,
    centre_name: s.testCenterName ?? s.centreName ?? s.centerName ?? null,
    centre_address: s.testCenterAddress ?? s.centreAddress ?? s.centerAddress ?? null,
    centre_city: s.testCenterCity ?? s.centreCity ?? s.centerCity ?? s.city ?? null,
    search_city: s.searchCity ?? null,
    occupation_name: s.occupationName ?? null,
    date: s.date ?? null,
    time: s.time ?? s.examTime ?? null,
    start_at: s.startAt ?? null,
    available_seats: s.availableSeats ?? null,
    language: s.language ?? null,
    resolved: s.resolved ?? Boolean(s.testCenterName ?? s.centreName ?? s.centerName),
    fresh: s.fresh ?? null,
  };
}

function bookingPublic(b: Record<string, unknown> | null | undefined) {
  if (!b) return null;
  return {
    id: b.id ?? null,
    reservation_id: b.bookingId ?? null,
    passenger_id: b.credentialId ?? null,
    occupation_id: b.occupation ?? null,
    occupation_name: b.occupationName ?? null,
    city: b.city ?? null,
    date: b.availableDate ?? null,
    language_code: b.examLanguage ?? null,
    centre_name: b.testCenterName ?? null,
    centre_address: b.testCenterAddress ?? null,
    centre_city: b.testCenterCity ?? null,
    time: b.examTime ?? null,
    available_seats: b.availableSeats ?? null,
    payment_status: b.paymentStatus ?? null,
    amount: b.amount ?? null,
    has_checkout: b.hasCheckout ?? false,
    created_at: b.createdAt ?? null,
  };
}

async function saveOrder(
  db: AppDb, actor: ApiActor,
  order: { id: string; passengerId?: number | null; bookingId?: number | null; reservationId?: string | null; kind: string; status: string; detail: unknown },
) {
  const detailJson = JSON.stringify(sanitizeAgentApiValue(order.detail ?? {}));
  await db.insert(schema.agentApiOrders).values({
    id: order.id, userId: actor.user.id,
    passengerId: order.passengerId ?? null, bookingId: order.bookingId ?? null,
    reservationId: order.reservationId ?? null, kind: order.kind,
    status: order.status, detailJson, updatedAt: new Date(),
  }).onConflictDoUpdate({
    target: schema.agentApiOrders.id,
    set: {
      passengerId: order.passengerId ?? null, bookingId: order.bookingId ?? null,
      reservationId: order.reservationId ?? null, kind: order.kind,
      status: order.status, detailJson, updatedAt: new Date(),
    },
  });
}

export async function handleAgentApi(
  req: Request,
  db: AppDb,
  baseCtx: Ctx,
): Promise<Response | null> {
  const url = new URL(req.url);
  const method = req.method.toUpperCase();

  if (url.pathname === AGENT_API_DOCS_PATH && method === "GET") {
    const origin = url.origin;
    if (url.searchParams.get("format") === "json") return json(agentApiDocs(origin));
    return new Response(agentApiDocsHtml(origin), {
      headers: { "content-type": "text/html; charset=utf-8", ...browserSecurityHeaders() },
    });
  }
  if (!url.pathname.startsWith(`${AGENT_API_BASE}/`) && url.pathname !== AGENT_API_BASE) {
    return null;
  }
  const path = url.pathname.slice(AGENT_API_BASE.length) || "/";
  const seg = path.split("/").filter(Boolean).map(decodeURIComponent);

  try {
    const actor = await authenticate(db, req, method, path);
    const body = method === "GET" ? {} : await readBody(req);
    const q = url.searchParams;
    const call = <T = Record<string, unknown>>(name: string, args: Record<string, unknown>) =>
      callAction<T>(db, baseCtx, actor, name, args);
    const upstreamRoute = async () =>
      call<{ upstreamEnabled: boolean; upstreamReady: boolean; message: string }>("qiwaLoginRoute", {});

    // ---- account / money ----
    if (method === "GET" && path === "/account") {
      const fresh = (await db.select().from(schema.users)
        .where(eq(schema.users.id, actor.user.id)).limit(1))[0] ?? actor.user;
      return json({
        id: fresh.id, name: fresh.name, role: fresh.role,
        balance: fresh.balance, currency: "BDT",
        searches: { left: await ensureQuota(db, fresh.id), quota: AGENT_API_DEFAULT_SEARCHES },
        searches_left: await ensureQuota(db, fresh.id),
        prices: await prices(db),
        upstream: await call("t2hubSystemStatus", {}).catch(() => null),
      });
    }
    if (method === "GET" && path === "/transactions") {
      const type = q.get("type") ?? "all";
      const data = await call("listTransactions", { type, scope: "mine" });
      return json(data);
    }
    if (method === "GET" && path === "/choice-works") {
      return json(await call("listWorks", {}));
    }
    if (method === "GET" && path === "/bill-report") {
      const data = await call<{ transactions: { type: string; amount: number }[] }>(
        "listTransactions", { type: "all", scope: "mine" });
      const billed = data.transactions.filter((t) => t.type === "bill")
        .reduce((s, t) => s + t.amount, 0);
      const paid = data.transactions.filter((t) => t.type === "payment")
        .reduce((s, t) => s + t.amount, 0);
      return json({
        bills: data.transactions.filter((t) => t.type === "bill"),
        total_billed: billed, total_paid: paid,
        balance_due: Math.max(billed - paid, 0), currency: "BDT",
      });
    }

    // ---- sub-agents ----
    if (path === "/sub-agent-monitoring" && method === "GET") {
      if (actor.owner.role === "agent") {
        const data = await call<{ subAgents: unknown[]; totals: unknown }>("getSubManagement", {});
        return json({ sub_agents: data.subAgents, totals: data.totals });
      }
      const subs = await db.select().from(schema.users)
        .where(eq(schema.users.role, "sub_agent")).orderBy(desc(schema.users.id)).limit(300);
      const visible = actor.owner.role === "admin"
        ? subs
        : subs.filter((s) => s.id === actor.user.id);
      return json({
        sub_agents: visible.map((s) => ({
          id: s.id, name: s.name, parent_agent_id: s.parentAgentId,
          status: s.status, balance: s.balance,
        })),
      });
    }
    if (seg[0] === "sub-agents") {
      if (method === "GET" && seg.length === 1) {
        if (actor.owner.role !== "agent") {
          const subs = await db.select().from(schema.users)
            .where(eq(schema.users.role, "sub_agent")).orderBy(desc(schema.users.id)).limit(300);
          const visible = actor.owner.role === "admin" ? subs : subs.filter((s) => s.id === actor.user.id);
          return json({ sub_agents: visible.map((s) => ({ id: s.id, name: s.name, phone_number: s.phoneNumber, status: s.status, balance: s.balance, rate: s.rate })) });
        }
        const data = await call<{ subAgents: unknown[] }>("getSubManagement", {});
        return json({ sub_agents: data.subAgents });
      }
      if (method === "POST" && seg.length === 1) {
        const data = await call("createSubAgent", {
          name: requireStr(body, "name"),
          phoneNumber: requireStr(body, "phone_number", "phoneNumber", "mobile"),
          password: requireStr(body, "password"),
          rate: asInt(pick(body, "rate")) ?? 0,
        });
        return json(data, 201);
      }
      const subId = asInt(seg[1]);
      if (!subId) throw new ApiError(400, "Sub-agent id is required.");
      if (method === "GET" && seg.length === 2) {
        const data = await call<{ subAgents: { id: number }[] }>("getSubManagement", {});
        const found = data.subAgents.find((s) => s.id === subId);
        if (!found) throw new ApiError(404, "Sub-agent not found.");
        return json({ sub_agent: found });
      }
      if (method === "POST" && seg.length === 2) {
        const current = await call<{ subAgents: Record<string, unknown>[] }>("getSubManagement", {});
        const found = current.subAgents.find((s) => s.id === subId);
        if (!found) throw new ApiError(404, "Sub-agent not found.");
        return json(await call("updateSubAgent", {
          subAgentId: subId,
          name: asStr(pick(body, "name")) || String(found.name ?? ""),
          status: asStr(pick(body, "status")) || String(found.status ?? "active"),
          rate: asInt(pick(body, "rate")) ?? Number(found.rate ?? 0),
        }));
      }
      if (method === "POST" && seg[2] === "balance") {
        return json(await call("shareBalanceToSubAgent", {
          subAgentId: subId,
          amount: requireInt(body, "amount"),
          note: asStr(pick(body, "note")),
        }));
      }
    }

    // ---- lists ----
    if (method === "GET" && path === "/occupations") {
      const passengerId = asInt(q.get("passenger_id"));
      if (passengerId) {
        await ownPassenger(db, actor.user.id, passengerId);
        return json(await call("paccoBookingOccupations", { credentialId: passengerId }));
      }
      const route = await upstreamRoute();
      if (route.upstreamEnabled) {
        const data = await call<{ upstreamEnabled: boolean; categories: { id: string; name: string }[]; occupations: { category_id: number; occupation_id: number; name: string; category_name: string; occupation_key: string }[]; message: string }>(
          "t2hubCentreOptions", {});
        if (!data.occupations.length) throw new ApiError(502, data.message || "t2hub occupation list dilo na.");
        return json({ occupations: data.occupations });
      }
      const rows = await db.select().from(schema.occupations)
        .orderBy(schema.occupations.name).limit(500);
      const byId = new Map<string, { id: string; name: string; categoryId: number | null }>();
      for (const o of STATIC_CENTRE_SEARCH_OCCUPATIONS) {
        byId.set(o.id, { id: o.id, name: o.name, categoryId: o.categoryId });
      }
      for (const r of rows) {
        if (r.paccId) byId.set(r.paccId, { id: r.paccId, name: r.name, categoryId: r.categoryId });
      }
      return json({ occupations: [...byId.values()].sort((a, b) => a.name.localeCompare(b.name)) });
    }
    if (method === "GET" && path === "/available-dates") {
      const passengerId = asInt(q.get("passenger_id"));
      const categoryId = asInt(q.get("category_id"));
      const city = q.get("city") ?? "";
      if (passengerId && categoryId !== null && city) {
        await ownPassenger(db, actor.user.id, passengerId);
        const data = await call<{ dates: string[]; note?: string | null }>(
          "paccoBookingDates", { credentialId: passengerId, categoryId, city });
        if (!data.dates.length && data.note) throw new ApiError(502, data.note);
        return json({ dates: data.dates.map((date) => ({ date, city })) });
      }
      const route = await upstreamRoute();
      if (route.upstreamEnabled) {
        if (categoryId === null) throw new ApiError(400, "category_id is required.");
        const data = await call<{
          pairs: { date: string; city: string }[]; message: string;
        }>("t2hubCentreOptions", {
          categoryId: String(categoryId),
          ...(city ? { city } : {}),
        });
        return json({ dates: data.pairs, message: data.message });
      }
      const today = new Date().toISOString().slice(0, 10);
      const rows = await db.select().from(schema.examSessions)
        .where(gte(schema.examSessions.date, today))
        .orderBy(schema.examSessions.date).limit(1000);
      const occupationId = q.get("occupation_id") ?? "";
      const grouped = new Map<string, { city: string | null; date: string; sessions: number; seats: number | null }>();
      for (const r of rows) {
        if (!r.date || !r.testCenterName || !r.time) continue;
        if (occupationId && r.occupationId !== occupationId) continue;
        if (categoryId !== null && r.categoryId !== categoryId) continue;
        const searchCity = r.searchCity ?? r.city;
        if (city && searchCity !== city) continue;
        const key = `${searchCity ?? ""}|${r.date}`;
        const freshSeats = r.seatsUpdatedAt && Date.now() - r.seatsUpdatedAt <= 30 * 60 * 1000
          ? r.availableSeats : null;
        const cur = grouped.get(key) ?? { city: searchCity, date: r.date, sessions: 0, seats: null };
        cur.sessions += 1;
        if (freshSeats !== null) cur.seats = (cur.seats ?? 0) + freshSeats;
        grouped.set(key, cur);
      }
      return json({ available: [...grouped.values()].slice(0, 300) });
    }
    if (method === "GET" && path === "/result-check") {
      const passengerId = asInt(q.get("passenger_id"));
      if (!passengerId) throw new ApiError(400, "passenger_id is required.");
      await ownPassenger(db, actor.user.id, passengerId);
      const reservationId = q.get("reservation_id") ?? undefined;
      const data = await call<{ bookings: Record<string, unknown>[]; credits: number | null }>(
        "paccoCandidateBookingInfo",
        { credentialId: passengerId, expectedReservationId: reservationId },
      );
      const bookings = reservationId
        ? data.bookings.filter((b) => String(b.bookingNo ?? "") === reservationId)
        : data.bookings;
      return json({
        credits: data.credits,
        results: bookings.map((b) => ({
          reservation_id: b.bookingNo, occupation: b.occupation,
          status: b.status, result: b.testResult, date: b.testDate,
          time: b.testTime, centre_name: b.testCenter, city: b.city,
          paid: b.paid, confirmed: b.confirmed,
          certificate_available: b.certificateAvailable,
        })),
      });
    }

    // ---- seat search ----
    if (method === "POST" && path === "/searches/reset") {
      const data = await call("agentApiResetSearches", {});
      return json(data);
    }
    if (method === "POST" && path === "/searches") {
      const passengerId = asInt(pick(body, "passenger_id"));
      const categoryId = asInt(pick(body, "category_id"));
      const city = requireStr(body, "city");
      const date = requireStr(body, "exam_date");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ApiError(400, "exam_date must be YYYY-MM-DD.");
      const languageCode = asStr(pick(body, "language_code"));
      if (categoryId === null) throw new ApiError(400, "category_id is required (see /occupations).");
      const occupationId = asStr(pick(body, "occupation_id")) || String(categoryId);
      await ensureQuota(db, actor.user.id);
      const debited = await db.update(schema.agentApiSearchQuotas)
        .set({ searchesLeft: sql`${schema.agentApiSearchQuotas.searchesLeft} - 1`, updatedAt: new Date() })
        .where(and(
          eq(schema.agentApiSearchQuotas.userId, actor.user.id),
          gte(schema.agentApiSearchQuotas.searchesLeft, 1),
        ))
        .returning({ left: schema.agentApiSearchQuotas.searchesLeft });
      if (!debited[0]) {
        throw new ApiError(402, "Search count finished. POST /searches/reset to buy a new count.");
      }
      const searchId = newAgentApiId("search");
      try {
        let sessions: Record<string, unknown>[] = [];
        let note: string | null = null;
        if (passengerId) {
          await ownPassenger(db, actor.user.id, passengerId);
          const data = await call<{ sessions: Record<string, unknown>[]; note: string | null }>(
            "paccoBookingResolveSessions",
            {
              credentialId: passengerId, categoryId, occupationId, city, date,
              ...(languageCode ? { languageCode } : {}),
            },
          );
          sessions = data.sessions; note = data.note;
        } else {
          const route = await upstreamRoute();
          if (route.upstreamEnabled) {
            const options = await call<{ categories: { id: string; name: string }[]; message: string }>(
              "t2hubCentreOptions", { categoryId: String(categoryId), city });
            const category = options.categories.find((c) => c.id === String(categoryId) || c.id === occupationId);
            if (!category) throw new ApiError(400, "category_id/occupation_id t2hub live occupation list e nai.");
            const data = await call<{
              rows: { centreName: string; city: string; address: string; date: string; startTime: string; seats: number | null; category: string; language: string }[];
              message: string;
            }>("t2hubCentreSearch", {
              categoryId: category.id, categoryName: category.name, city, date,
            });
            sessions = data.rows.map((r) => ({
              centreName: r.centreName, centreAddress: r.address,
              centreCity: r.city, searchCity: city, occupationName: r.category,
              date: r.date, time: r.startTime, availableSeats: r.seats,
              language: r.language, resolved: true, fresh: true,
            }));
            note = data.message;
          } else {
            if (!languageCode) {
              throw new ApiError(400, "passenger_id or language_code is required for seat search.");
            }
            const data = await call<{ sessions: Record<string, unknown>[]; note: string }>(
              "loadedExamSessions",
              { occupationId, categoryId, city, date, languageCode },
            );
            sessions = data.sessions; note = data.note;
          }
        }
        const result = {
          id: searchId, status: "completed",
          category_id: categoryId, city, exam_date: date,
          language_code: languageCode || null,
          sessions: sessions.map(sessionPublic),
          note: note ? sanitizeBrowserError(note) : null,
          searches_left: debited[0].left,
        };
        await db.insert(schema.agentApiSearches).values({
          id: searchId, userId: actor.user.id, passengerId,
          occupationId, categoryId, city, examDate: date, languageCode,
          status: "completed", resultJson: JSON.stringify(result),
          updatedAt: new Date(),
        });
        return json(result, 201);
      } catch (err) {
        await db.update(schema.agentApiSearchQuotas)
          .set({ searchesLeft: sql`${schema.agentApiSearchQuotas.searchesLeft} + 1`, updatedAt: new Date() })
          .where(eq(schema.agentApiSearchQuotas.userId, actor.user.id));
        throw err;
      }
    }
    if (method === "GET" && seg[0] === "searches" && seg[1]) {
      const row = (await db.select().from(schema.agentApiSearches)
        .where(and(eq(schema.agentApiSearches.id, seg[1]), eq(schema.agentApiSearches.userId, actor.user.id)))
        .limit(1))[0];
      if (!row) throw new ApiError(404, "Search not found.");
      return json(JSON.parse(row.resultJson) as unknown);
    }

    // ---- passengers ----
    if (seg[0] === "passengers" && seg.length === 1) {
      if (method === "GET") {
        const rows = await db.select().from(schema.qiwaCredentials)
          .where(eq(schema.qiwaCredentials.userId, actor.user.id))
          .orderBy(desc(schema.qiwaCredentials.id)).limit(300);
        return json({ passengers: rows.map(passengerPublic) });
      }
      if (method === "POST") {
        const email = requireStr(body, "email");
        const password = requireStr(body, "password");
        const otpCode = asStr(pick(body, "otp_code"));
        if (otpCode) {
          const route = await upstreamRoute();
          if (route.upstreamEnabled) {
            throw new ApiError(400, "t2hub API enabled — age POST /passengers diye connect kore latest OTP nao, tarpor POST /passengers/{id}/otp te code dao. Old Qiwa manual OTP route bondho, code use kora hoi nai.");
          }
          const data = await call("paccoQiwaManualOtp", { email, password, otp: otpCode });
          return json(data, 201);
        }
        const shell = await call<{ credentialId: number }>("paccoSavePassengerShell", {
          email, password,
          name: asStr(pick(body, "name")) || undefined,
          passport: asStr(pick(body, "passport", "passport_no")) || undefined,
          phone: asStr(pick(body, "phone")) || undefined,
        });
        if (pick(body, "connect") === false || pick(body, "save_only") === true) {
          const row = await ownPassenger(db, actor.user.id, shell.credentialId);
          return json({ passenger: passengerPublic(row), otp_required: false }, 201);
        }
        const data = await call<Record<string, unknown>>("qiwaLoginStart", { email, password });
        const passengerId = typeof data.credentialId === "number" && data.credentialId > 0
          ? data.credentialId : shell.credentialId;
        const row = await ownPassenger(db, actor.user.id, passengerId);
        return json({
          ...data, email, passenger_id: passengerId,
          passenger: passengerPublic(row),
          otp_required: data.otpSent === true,
          next: data.otpSent === true ? `POST /passengers/${passengerId}/otp` : null,
        }, 201);
      }
    }
    if (method === "POST" && path === "/passengers/token") {
      const email = requireStr(body, "email");
      const password = requireStr(body, "password");
      const token = requireStr(body, "token", "svp_token");
      const shell = await call<{ credentialId: number }>("paccoSavePassengerShell", {
        email, password,
        name: asStr(pick(body, "name")) || undefined,
        passport: asStr(pick(body, "passport", "passport_no")) || undefined,
        phone: asStr(pick(body, "phone")) || undefined,
      });
      const connected = await call<{ loggedIn: boolean; message: string }>(
        "paccoQiwaTokenConnect",
        { email, password, credentialId: shell.credentialId, svpToken: token },
      );
      if (!connected.loggedIn) throw new ApiError(400, connected.message);
      const row = await ownPassenger(db, actor.user.id, shell.credentialId);
      return json({ passenger: passengerPublic(row) }, 201);
    }
    if (seg[0] === "passengers" && seg[1] && seg[1] !== "token") {
      const passengerId = asInt(seg[1]);
      if (!passengerId) throw new ApiError(400, "Passenger id is required.");
      if (method === "GET" && seg.length === 2) {
        return json({ passenger: passengerPublic(await ownPassenger(db, actor.user.id, passengerId)) });
      }
      if (method === "POST" && seg.length === 2) {
        await ownPassenger(db, actor.user.id, passengerId);
        await call("paccoPassengerUpdate", {
          credentialId: passengerId,
          name: asStr(pick(body, "name")) || undefined,
          email: asStr(pick(body, "email")) || undefined,
          phone: asStr(pick(body, "phone")) || undefined,
          passportNo: asStr(pick(body, "passport_no", "passport")) || undefined,
        });
        return json({ passenger: passengerPublic(await ownPassenger(db, actor.user.id, passengerId)) });
      }
      if (method === "POST" && seg[2] === "delete") {
        await ownPassenger(db, actor.user.id, passengerId);
        return json(await call("paccoQiwaDelete", { credentialId: passengerId }));
      }
      if (method === "POST" && seg[2] === "connect") {
        await ownPassenger(db, actor.user.id, passengerId);
        return json(await call("paccoQiwaReboot", { credentialId: passengerId }));
      }
      if (method === "POST" && seg[2] === "otp") {
        const row = await ownPassenger(db, actor.user.id, passengerId);
        const code = requireStr(body, "code");
        const route = await upstreamRoute();
        return json(await call(
          route.upstreamEnabled || row.provider === "t2hub" ? "t2hubQiwaOtp" : "paccoQiwaOtp",
          { email: row.email, otp: code },
        ));
      }
      if (method === "POST" && seg[2] === "connect-token") {
        const row = await ownPassenger(db, actor.user.id, passengerId);
        const token = requireStr(body, "token", "svp_token");
        const password = asStr(pick(body, "password")) || undefined;
        const connected = await call<{ loggedIn: boolean; message: string }>(
          "paccoQiwaTokenConnect",
          { email: row.email, password, credentialId: passengerId, svpToken: token },
        );
        if (!connected.loggedIn) throw new ApiError(400, connected.message);
        return json({ passenger: passengerPublic(await ownPassenger(db, actor.user.id, passengerId)) });
      }
      if (method === "POST" && seg[2] === "disconnect") {
        await ownPassenger(db, actor.user.id, passengerId);
        return json(await call("paccoQiwaLogout", { credentialId: passengerId }));
      }
      if (method === "GET" && seg[2] === "bookings" && seg.length === 3) {
        await ownPassenger(db, actor.user.id, passengerId);
        const data = await call<{ candidate: unknown; credits: number | null; bookings: Record<string, unknown>[]; note: string | null }>(
          "paccoCandidateBookingInfo", { credentialId: passengerId });
        return json({
          passenger: data.candidate, credits: data.credits, note: data.note,
          bookings: data.bookings.map((b) => ({
            reservation_id: b.bookingNo, occupation: b.occupation,
            occupation_id: b.occupationId, language_code: b.languageCode,
            status: b.status, date: b.testDate, time: b.testTime,
            centre_name: b.testCenter, city: b.city,
            available_seats: b.availableSeats, result: b.testResult,
            paid: b.paid, confirmed: b.confirmed, cancelled: b.cancelled,
            ticket_available: b.ticketAvailable,
            certificate_available: b.certificateAvailable,
            native_reschedule_eligible: b.nativeRescheduleEligible,
          })),
        });
      }
      if (seg[2] === "bookings" && seg[3]) {
        const reservationId = seg[3];
        if (!/^\d+$/.test(reservationId)) throw new ApiError(400, "Reservation id must be numeric.");
        await ownPassenger(db, actor.user.id, passengerId);
        if (method === "POST" && seg[4] === "cancel") {
          const local = (await db.select().from(schema.examBookings)
            .where(and(
              eq(schema.examBookings.veoUserId, actor.user.id),
              eq(schema.examBookings.bookingId, reservationId),
            )).orderBy(desc(schema.examBookings.id)).limit(1))[0];
          if (!local) {
            throw new ApiError(404, "This reservation has no VEO booking row to cancel. Cancel it from the dashboard candidate page.");
          }
          return json(await call("paccoBookingCancel", {
            bookingId: local.id,
            reason: asStr(pick(body, "reason")) || "Cancelled via Agent API",
          }));
        }
        if (method === "GET" && (seg[4] === "ticket" || seg[4] === "certificate")) {
          const data = await call<{
            filename: string; contentType: string; pdfBase64: string;
            chargeRequired?: { price: number | null; subAgentPrice: number | null } | null;
            charged?: number | null;
          }>(
            seg[4] === "ticket" ? "paccoCandidateBookingTicket" : "paccoCandidateBookingCertificate",
            {
              credentialId: passengerId, reservationId,
              acceptCharge: q.get("accept_charge") === "1",
            },
          );
          if (data.chargeRequired) {
            return json({
              error: {
                code: "charge_required",
                message: "Repeat with ?accept_charge=1 to pay and download.",
                price: data.chargeRequired.price,
                sub_agent_price: data.chargeRequired.subAgentPrice,
              },
            }, 402);
          }
          if (q.get("format") === "json") {
            return json({
              filename: data.filename, content_type: data.contentType,
              pdf_base64: data.pdfBase64, charged: data.charged ?? null,
            });
          }
          return new Response(Buffer.from(data.pdfBase64, "base64"), {
            headers: {
              "content-type": data.contentType || "application/pdf",
              "content-disposition": `attachment; filename="${data.filename.replace(/"/g, "")}"`,
              ...(data.charged !== null && data.charged !== undefined
                ? { "x-charged": String(data.charged) } : {}),
              ...browserSecurityHeaders(),
            },
          });
        }
      }
    }

    // ---- SVP registration (VEO addition, same dashboard flow) ----
    if (seg[0] === "registrations") {
      if (method === "GET" && seg.length === 1) {
        const data = await call<{ registrations: Record<string, unknown>[] }>(
          "listRegistrations", { scope: "mine" });
        return json({
          registrations: data.registrations.map((r) => ({
            id: r.id, candidate_name: r.candidateName, passport_no: r.passportNo,
            email: r.email, status: r.status, run_state: r.runState,
            run_detail: r.runDetail, confirmation_id: r.confirmationId || null,
            created_at: r.createdAt,
          })),
        });
      }
      if (method === "POST" && seg.length === 1) {
        const data = await call("createRegistration", {
          candidateName: requireStr(body, "candidate_name", "candidateName", "name"),
          passportNo: requireStr(body, "passport_no", "passportNo", "passport"),
          nationality: asStr(pick(body, "nationality")) || "Bangladesh",
          firstName: asStr(pick(body, "first_name", "firstName")) || undefined,
          lastName: asStr(pick(body, "last_name", "lastName")) || undefined,
          dob: asStr(pick(body, "dob")) || undefined,
          sex: asStr(pick(body, "sex")) || undefined,
          passportExpiry: asStr(pick(body, "passport_expiry", "passportExpiry")) || undefined,
          nid: asStr(pick(body, "nid")) || undefined,
          mobile: asStr(pick(body, "mobile")) || undefined,
          phone: asStr(pick(body, "phone")) || undefined,
          education: asStr(pick(body, "education")) || undefined,
          residence: asStr(pick(body, "residence")) || "Bangladesh",
          email: asStr(pick(body, "email")) || undefined,
          password: asStr(pick(body, "password")) || undefined,
        });
        return json(data, 201);
      }
      const regId = asInt(seg[1]);
      if (regId && method === "POST" && seg[2] === "make") {
        return json(await call("makeRegistration", { id: regId }));
      }
      if (regId && method === "POST" && seg[2] === "otp") {
        return json(await call("submitRegistrationOtp", {
          id: regId, code: requireStr(body, "code", "otp"),
        }));
      }
    }

    // ---- booking ----
    if (method === "POST" && path === "/bookings/prepare") {
      const passengerId = requireInt(body, "passenger_id");
      await ownPassenger(db, actor.user.id, passengerId);
      const sessionToken = requireStr(body, "session_token", "selection_ref");
      const type = asStr(pick(body, "type")) || "new";
      if (!["new", "reschedule", "credit"].includes(type)) {
        throw new ApiError(400, "type must be new, reschedule or credit.");
      }
      const occupationId = asStr(pick(body, "occupation_id"));
      const reservationId = asStr(pick(body, "reservation_id"));
      if (type === "new" && !occupationId) throw new ApiError(400, "occupation_id is required for type=new.");
      if (type !== "new" && !reservationId) throw new ApiError(400, "reservation_id is required for reschedule/credit.");
      const languageCode = asStr(pick(body, "language_code")) || "bn";
      let data: { alreadyBooked: boolean; booking: Record<string, unknown>; status?: string };
      if (type === "reschedule") {
        const prep = await call<{ bookingId: number }>("paccoNativeReschedulePrepare", {
          credentialId: passengerId, reservationId,
        });
        const moved = await call<{ booking: Record<string, unknown>; proven?: boolean; orderStatus?: string }>(
          "paccoBookingReschedule",
          { bookingId: prep.bookingId, newSelectionRef: sessionToken, languageCode });
        data = { alreadyBooked: false, booking: moved.booking,
          status: moved.proven ? "completed" : moved.orderStatus || "processing" };
      } else {
        data = await call<{ alreadyBooked: boolean; booking: Record<string, unknown> }>(
          "paccoBookingReserve",
          {
            selectionRef: sessionToken,
            credentialId: passengerId,
            languageCode,
            balanceFlow: type === "credit" ? "reschedule" : "booking",
          },
        );
        if (type === "credit" && !data.alreadyBooked) {
          const credited = await call<{ booking: Record<string, unknown> }>(
            "paccoRescheduleApplyCredit",
            {
              bookingId: asInt(data.booking.id),
              occupationId: occupationId || asStr(data.booking.occupation),
              balanceFlow: "reschedule",
            },
          );
          data = { alreadyBooked: false, booking: credited.booking };
        }
      }
      const orderId = newAgentApiId("order");
      const booking = bookingPublic(data.booking);
      const status = data.alreadyBooked ? "already_booked" : data.status || "prepared";
      await saveOrder(db, actor, {
        id: orderId, passengerId,
        bookingId: asInt(data.booking.id),
        reservationId: asStr(data.booking.bookingId) || reservationId || null,
        kind: type, status, detail: { booking },
      });
      return json({
        order_id: orderId, prepare_token: orderId, status,
        already_booked: data.alreadyBooked, booking,
      }, 201);
    }

    if (method === "POST" && path === "/bookings") {
      const methodName = (asStr(pick(body, "method", "payment_method")) || "payment").toLowerCase();
      const prepareToken = asStr(pick(body, "prepare_token"));
      const idempotencyKey = req.headers.get("idempotency-key")?.trim() ?? "";
      if (prepareToken && idempotencyKey && idempotencyKey !== prepareToken) {
        throw new ApiError(400, "Idempotency-Key must match prepare_token.");
      }
      let orderId = prepareToken || asStr(pick(body, "order_id", "orderId"));
      let passengerId = asInt(pick(body, "passenger_id", "passengerId", "credential_id"));
      let bookingId = asInt(pick(body, "booking_id", "bookingId"));
      let occupationId = asStr(pick(body, "occupation_id", "occupationId"));
      let reservationId = asStr(pick(body, "reservation_id", "reservationId")) || null;
      let orderKind = "";

      if (orderId) {
        const order = (await db.select().from(schema.agentApiOrders)
          .where(and(eq(schema.agentApiOrders.id, orderId), eq(schema.agentApiOrders.userId, actor.user.id)))
          .limit(1))[0];
        if (!order) throw new ApiError(404, "Order not found.");
        passengerId = passengerId ?? order.passengerId;
        bookingId = bookingId ?? order.bookingId;
        reservationId = reservationId ?? order.reservationId;
        orderKind = order.kind;
      }
      // Direct book: selection -> prepare -> credit/payment in one call.
      const selectionRef = asStr(pick(body, "session_token", "selection_ref", "selectionRef"));
      if (!bookingId && selectionRef && methodName !== "reschedule") {
        if (!passengerId) throw new ApiError(400, "passenger_id is required.");
        await ownPassenger(db, actor.user.id, passengerId);
        const prepared = await call<{ alreadyBooked: boolean; booking: Record<string, unknown> }>(
          "paccoBookingReserve",
          {
            selectionRef, credentialId: passengerId,
            languageCode: requireStr(body, "language_code", "languageCode"),
            balanceFlow: asStr(pick(body, "balance_flow")) === "reschedule" ? "reschedule" : "booking",
          },
        );
        bookingId = asInt(prepared.booking.id);
        occupationId = occupationId || asStr(prepared.booking.occupation);
        reservationId = asStr(prepared.booking.bookingId) || null;
        orderId = orderId || newAgentApiId("order");
        if (prepared.alreadyBooked) {
          const booking = bookingPublic(prepared.booking);
          await saveOrder(db, actor, { id: orderId, passengerId, bookingId, reservationId, kind: "booking", status: "already_booked", detail: { booking } });
          return json({ order_id: orderId, status: "already_booked", booking });
        }
      }
      if (!orderId) orderId = newAgentApiId("order");
      if (prepareToken && !pick(body, "method")) {
        let status = "prepared";
        let booking: unknown = null;
        if (bookingId && orderKind === "reschedule") {
          try {
            await call("paccoBookingConfirmReschedule", { bookingId });
            status = "completed";
          } catch (e) {
            const msg = e instanceof Error ? e.message : "";
            status = /result ekhono confirm na/i.test(msg)
              ? "needs_review" : "processing";
          }
        } else if (bookingId) {
          try {
            const checked = await call<{ state: string; booking: Record<string, unknown> }>(
              "paccoBookingPaymentStatus", { bookingId });
            status = checked.state === "paid" ? "confirmed" : checked.state;
            booking = bookingPublic(checked.booking);
          } catch { /* prepared order remains pollable */ }
        }
        await saveOrder(db, actor, {
          id: orderId, passengerId, bookingId, reservationId,
          kind: "booking", status, detail: { booking },
        });
        return json({ order_id: orderId, status, booking });
      }

      if (methodName === "reschedule" || methodName === "native_reschedule") {
        if (!bookingId && passengerId && reservationId) {
          const prep = await call<{ bookingId: number; occupation: { id: string } }>(
            "paccoNativeReschedulePrepare",
            { credentialId: passengerId, reservationId });
          bookingId = prep.bookingId;
          occupationId = occupationId || prep.occupation.id;
        }
        if (!bookingId) throw new ApiError(400, "booking_id or passenger_id+reservation_id is required for reschedule.");
        if (!selectionRef) throw new ApiError(400, "selection_ref for the new session is required.");
        const moved = await call<{ booking: Record<string, unknown>; proven?: boolean; orderStatus?: string; source?: string }>(
          "paccoBookingReschedule", {
            bookingId, newSelectionRef: selectionRef,
            newDate: asStr(pick(body, "new_date", "date")) || undefined,
            languageCode: asStr(pick(body, "language_code", "languageCode")) || undefined,
          });
        let status = moved.proven ? "completed" : moved.orderStatus || "processing";
        if (moved.proven || moved.source !== "t2hub") {
          try {
            await call("paccoBookingConfirmReschedule", { bookingId });
            status = "completed";
          } catch (e) {
            const msg = e instanceof Error ? e.message : "";
            status = /result ekhono confirm na/i.test(msg)
              ? "needs_review" : "processing";
          }
        }
        const booking = bookingPublic(moved.booking);
        await saveOrder(db, actor, {
          id: orderId, passengerId, bookingId,
          reservationId: asStr(moved.booking.bookingId) || reservationId,
          kind: "reschedule", status, detail: { booking },
        });
        return json({ order_id: orderId, status, booking });
      }

      if (!bookingId) {
        throw new ApiError(400, "order_id, booking_id, or passenger_id+selection_ref+language_code is required.");
      }
      const local = (await db.select().from(schema.examBookings)
        .where(and(eq(schema.examBookings.id, bookingId), eq(schema.examBookings.veoUserId, actor.user.id)))
        .limit(1))[0];
      if (!local) throw new ApiError(404, "Booking not found.");
      passengerId = passengerId ?? local.credentialId;
      occupationId = occupationId || (local.occupation ?? "");
      reservationId = reservationId ?? local.bookingId;

      if (methodName === "credit") {
        if (!occupationId) throw new ApiError(400, "occupation_id is required for credit booking.");
        const data = await call<{ paidVerified: boolean; booking: Record<string, unknown>; note: string }>(
          "paccoRescheduleApplyCredit",
          {
            bookingId, occupationId,
            expectedCentre: asStr(pick(body, "expected_centre", "centre_name")) || undefined,
            balanceFlow: asStr(pick(body, "balance_flow")) === "booking" ? "booking" : "reschedule",
          },
        );
        const booking = bookingPublic(data.booking);
        const status = data.paidVerified ? "confirmed" : "pending";
        await saveOrder(db, actor, { id: orderId, passengerId, bookingId, reservationId, kind: "credit", status, detail: { booking, note: data.note } });
        return json({ order_id: orderId, status, paid_verified: data.paidVerified, note: data.note, booking });
      }
      if (methodName === "payment" || methodName === "card" || methodName === "apppayment") {
        const returnUrl = asStr(pick(body, "return_url", "returnUrl"));
        if (!returnUrl) throw new ApiError(400, "return_url is required for payment checkout.");
        const data = await call<{ checkoutId: string; hyperpayUrl: string; reused: boolean; booking: Record<string, unknown> }>(
          "paccoBookingPaymentInit",
          { bookingId, returnUrl, forceNew: pick(body, "force_new") === true || undefined },
        );
        const booking = bookingPublic(data.booking);
        await saveOrder(db, actor, { id: orderId, passengerId, bookingId, reservationId, kind: "payment", status: "pending_payment", detail: { booking } });
        // Checkout id/url are the payment product itself (operator
        // pays by card there); VEO never sees card details.
        return Response.json({
          order_id: orderId, status: "pending_payment",
          checkout_id: data.checkoutId, payment_url: data.hyperpayUrl,
          reused: data.reused, booking,
        }, { headers: browserSecurityHeaders() });
      }
      throw new ApiError(400, "method must be credit, payment or reschedule.");
    }

    if (method === "GET" && seg[0] === "bookings" && seg[1]) {
      const order = (await db.select().from(schema.agentApiOrders)
        .where(and(eq(schema.agentApiOrders.id, seg[1]), eq(schema.agentApiOrders.userId, actor.user.id)))
        .limit(1))[0];
      if (!order) throw new ApiError(404, "Order not found.");
      let detail: unknown = {};
      try { detail = JSON.parse(order.detailJson); } catch { detail = {}; }
      let status = order.status;
      let reservationId = order.reservationId;
      if (order.bookingId && status !== "confirmed" && status !== "completed" && status !== "already_booked") {
        try {
          if (order.kind === "reschedule") {
            await call("paccoBookingConfirmReschedule", { bookingId: order.bookingId });
            status = "completed";
          } else {
            const data = await call<{ state: string; paid: boolean | null; amount: number | null; booking: Record<string, unknown> }>(
              "paccoBookingPaymentStatus", { bookingId: order.bookingId });
            status = data.state === "paid" ? "confirmed" : data.state;
            detail = { booking: bookingPublic(data.booking), paid: data.paid, amount: data.amount };
            reservationId = asStr(data.booking.bookingId) || order.reservationId;
          }
          await saveOrder(db, actor, {
            id: order.id, passengerId: order.passengerId, bookingId: order.bookingId,
            reservationId,
            kind: order.kind, status, detail,
          });
        } catch (e) {
          if (order.kind === "reschedule") {
            const msg = e instanceof Error ? e.message : "";
            status = /result ekhono confirm na/i.test(msg)
              ? "needs_review" : "processing";
          }
          // Keep stored order state; proof refresh is best-effort.
        }
      }
      return json({
        order_id: order.id, status, kind: order.kind,
        passenger_id: order.passengerId, reservation_id: order.reservationId,
        ...(detail && typeof detail === "object" ? detail as Record<string, unknown> : {}),
        created_at: order.createdAt.toISOString(),
        updated_at: order.updatedAt.toISOString(),
      });
    }

    throw new ApiError(404, "Endpoint not found. See /api/takamol/agent/docs.");
  } catch (err) {
    const status = err instanceof ApiError ? err.status : 400;
    const issues = (err as { issues?: { message?: unknown }[] })?.issues;
    const raw = Array.isArray(issues) && issues.length
      ? String(issues[0]?.message ?? "")
      : err instanceof Error ? err.message : "Request failed.";
    return json({ error: sanitizeBrowserError(raw) }, status);
  }
}
