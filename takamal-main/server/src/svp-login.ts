// Pure SVP login response/chain helpers.
//
// Qiwa/PACC and the optional t2hub passenger API both return nested,
// sometimes inconsistent JSON. These helpers deliberately distinguish
// an explicit captcha demand from harmless fields such as
// `recaptcha_required:false` or `skip_recaptcha_step:true`: the old
// substring scan treated either as a captcha block and stopped the
// login chain before the Pacco/t2hub-style path was even tried.

export type SvpLoginMode = "t2hub" | "pacco" | "real" | "panel";

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function walk(
  data: unknown,
  visit: (key: string, value: unknown) => boolean,
  depth = 0,
): boolean {
  if (depth > 6 || data === null || typeof data !== "object") return false;
  if (Array.isArray(data)) return data.some((v) => walk(v, visit, depth + 1));
  for (const [key, value] of Object.entries(data)) {
    if (visit(key, value)) return true;
    if (walk(value, visit, depth + 1)) return true;
  }
  return false;
}

function truthyFlag(value: unknown): boolean {
  return (
    value === true ||
    value === 1 ||
    (typeof value === "string" &&
      /^(true|yes|required|1)$/i.test(value.trim()))
  );
}

function falseyFlag(value: unknown): boolean {
  return (
    value === false ||
    value === 0 ||
    value === null ||
    (typeof value === "string" &&
      /^(false|no|not required|0|)$/i.test(value.trim()))
  );
}

const CAPTCHA_DEMAND =
  /(recaptcha|captcha).{0,80}(required|failed|failure|invalid|missing|verify|verification|challenge|solve|complete|expired)|(required|failed|failure|invalid|missing|verify|verification|challenge|solve|complete|expired).{0,80}(recaptcha|captcha)/i;
const CAPTCHA_NEGATED =
  /(recaptcha|captcha).{0,40}(not required|not needed|skipped|disabled|passed|success)|(skip|skipped|disable|disabled).{0,40}(recaptcha|captcha)/i;

export function qiwaRecaptchaRequired(data: unknown): boolean {
  if (typeof data === "string") {
    return CAPTCHA_DEMAND.test(data) && !CAPTCHA_NEGATED.test(data);
  }
  return walk(data, (key, value) => {
    const k = key.toLowerCase();
    if (/skip.*(recaptcha|captcha)|(recaptcha|captcha).*skip/.test(k)) {
      return false;
    }
    if (/(recaptcha|captcha).*(required|needed|challenge)/.test(k)) {
      return truthyFlag(value);
    }
    if (/^(recaptcha|captcha)$/.test(k)) {
      if (falseyFlag(value)) return false;
      if (truthyFlag(value)) return true;
      if (typeof value === "string") {
        return CAPTCHA_DEMAND.test(value) && !CAPTCHA_NEGATED.test(value);
      }
      // An errors.recaptcha object/array is an explicit field error.
      return isRecord(value) || Array.isArray(value);
    }
    if (typeof value === "string" && /(recaptcha|captcha)/i.test(value)) {
      return CAPTCHA_DEMAND.test(value) && !CAPTCHA_NEGATED.test(value);
    }
    return false;
  });
}

function findMessage(data: unknown, depth = 0): string | null {
  if (depth > 5 || data === null || typeof data !== "object") return null;
  if (Array.isArray(data)) {
    for (const v of data) {
      const m = findMessage(v, depth + 1);
      if (m) return m;
    }
    return null;
  }
  const obj = data as Record<string, unknown>;
  for (const k of ["message", "error", "msg", "detail"]) {
    const v = obj[k];
    if (typeof v === "string" && v.trim()) return v.trim().slice(0, 300);
  }
  for (const v of Object.values(obj)) {
    const m = findMessage(v, depth + 1);
    if (m) return m;
  }
  return null;
}

export function qiwaBodyErrorMessage(data: unknown): string | null {
  if (!isRecord(data)) {
    return typeof data === "string" &&
      /(recaptcha|captcha|error|invalid|wrong|failed)/i.test(data)
      ? data.slice(0, 300)
      : null;
  }
  if (data.success === false || data.ok === false) {
    return findMessage(data) ?? "Qiwa refused the request.";
  }
  if (typeof data.error === "string" && data.error.trim()) {
    return data.error.slice(0, 300);
  }
  if (isRecord(data.error) && Object.keys(data.error).length) {
    return findMessage(data.error) ?? "Qiwa refused the request.";
  }
  if (isRecord(data.errors) && Object.keys(data.errors).length) {
    return findMessage(data) ?? "Qiwa refused the request.";
  }
  if (Array.isArray(data.errors) && data.errors.length) {
    return findMessage(data) ?? "Qiwa refused the request.";
  }
  if (
    typeof data.raw === "string" &&
    /(recaptcha|captcha|error|invalid|wrong|failed)/i.test(data.raw)
  ) {
    return data.raw.slice(0, 300);
  }
  return null;
}

export function qiwaResponseOk(r: { status: number; data: unknown }): boolean {
  return (
    r.status >= 200 &&
    r.status < 300 &&
    !qiwaBodyErrorMessage(r.data) &&
    !qiwaRecaptchaRequired(r.data)
  );
}

/**
 * A definitive refusal from one distinct login method may fall through
 * to the next method. Network/timeout, rate-limit and upstream 5xx
 * stop the chain: a code may already have been sent, or another auth
 * attempt would only burn the account's attempt budget.
 */
export function loginFailureCanFallThrough(r: {
  status: number;
  data: unknown;
}): boolean {
  if (qiwaRecaptchaRequired(r.data)) return true;
  return [400, 401, 403, 404, 409, 422].includes(r.status);
}

export function loginFailureMustStop(r: {
  status: number;
  data: unknown;
}): boolean {
  return !loginFailureCanFallThrough(r);
}

// ---------- optional t2hub passenger API shapes ----------

export interface T2hubPassenger {
  id: string;
  email: string;
  name: string;
  passportNo: string;
  phone: string;
  passportUrl: string;
  photoUrl: string;
  loginStatus: string;
  connectedUntil: string;
  credits: number | null;
  connected: boolean;
  otpRequired: boolean;
  choiceDone: boolean;
  token: string | null;
  loginError: string;
  loginErrorCode: string;
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "";
}

function passengerRecord(data: unknown, depth = 0): Record<string, unknown> | null {
  if (depth > 4 || data === null || typeof data !== "object" || Array.isArray(data)) return null;
  const obj = data as Record<string, unknown>;
  if (obj.id !== undefined && (obj.email !== undefined || isRecord(obj.login))) return obj;
  for (const k of ["passenger", "data", "result"]) {
    const nested = passengerRecord(obj[k], depth + 1);
    if (nested) return nested;
  }
  return null;
}

// login.until is documented ISO-8601 with offset. Accept epoch
// seconds/ms too, and normalize to ISO so status sync can store and
// compare one instant. An unparseable until never expires a login
// the passenger explicitly reports as connected.
export function parseT2hubConnectedUntilMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value < 10_000_000_000 ? value * 1000 : value;
  }
  const raw = str(value);
  if (!raw) return null;
  if (/^\d+(\.\d+)?$/.test(raw)) {
    const n = Number(raw);
    return Number.isFinite(n) && n > 0
      ? (n < 10_000_000_000 ? n * 1000 : n) : null;
  }
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

export type T2hubLoginStatus =
  | "disconnected" | "connecting" | "otp_required" | "connected" | "failed" | "";

export function parseT2hubPassenger(
  data: unknown,
  allowBareId = false,
): T2hubPassenger | null {
  let obj = passengerRecord(data);
  if (!obj && allowBareId && isRecord(data)) {
    const nested = isRecord(data.passenger) ? data.passenger : data;
    if (nested.id !== undefined) obj = nested;
  }
  if (!obj) return null;
  const id = str(obj.id);
  if (!id) return null;
  const login = isRecord(obj.login) ? obj.login : {};
  const rawStatus = str(login.status).toLowerCase();
  const loginStatus: T2hubLoginStatus =
    rawStatus === "disconnected" || rawStatus === "connecting" ||
    rawStatus === "otp_required" || rawStatus === "connected" ||
    rawStatus === "failed" ? rawStatus : "";
  // Exact docs passenger: passport (not passport_no), credits,
  // login:{status,until}. Older aliases stay as fallback only.
  const untilMs = parseT2hubConnectedUntilMs(login.until);
  const connectedUntil = untilMs === null ? str(login.until)
    : new Date(untilMs).toISOString();
  const creditsRaw = obj.credits;
  return {
    id,
    email: str(obj.email).toLowerCase(),
    name: str(obj.name),
    passportNo: (str(obj.passport) || str(obj.passport_no) ||
      str(obj.passport_number)).toUpperCase(),
    phone: str(obj.phone),
    passportUrl: str(obj.passport_url) || str(obj.passport_image_url) ||
      str(obj.passport_document_url) || str(obj.passport_doc_url) ||
      (isRecord(obj.profile) ? str(obj.profile.passport_url) ||
        str(obj.profile.passport_image_url) : "") ||
      (isRecord(obj.documents) ? str(obj.documents.passport_url) ||
        str(obj.documents.passport) : ""),
    photoUrl: str(obj.photo_url) || str(obj.personal_photo_url) ||
      str(obj.picture_url) || str(obj.profile_photo_url) ||
      str(obj.avatar_url) ||
      (isRecord(obj.profile) ? str(obj.profile.personal_photo_url) ||
        str(obj.profile.photo_url) || str(obj.profile.picture_url) : "") ||
      (isRecord(obj.documents) ? str(obj.documents.picture_url) ||
        str(obj.documents.photo_url) : ""),
    loginStatus,
    connectedUntil,
    credits: typeof creditsRaw === "number" && Number.isFinite(creditsRaw)
      ? creditsRaw
      : typeof creditsRaw === "string" && creditsRaw.trim() !== "" &&
          Number.isFinite(Number(creditsRaw)) ? Number(creditsRaw) : null,
    // A connected login past its `until` is expired, not Active.
    connected: loginStatus === "connected" &&
      !(untilMs !== null && untilMs <= Date.now()),
    otpRequired: loginStatus === "otp_required",
    choiceDone: truthyFlag(obj.choice_done),
    // Exact passenger contract carries no SVP token to VEO. Token
    // connect is a separate operator-supplied flow.
    token: null,
    // Exact failed shape: login:{status:"failed",reason:{code,message}}.
    loginError: str(login.error) || str(login.message) ||
      (isRecord(login.reason) ? str(login.reason.message) : ""),
    loginErrorCode: isRecord(login.reason)
      ? str(login.reason.code).toLowerCase() : "",
  };
}

export function parseT2hubPassengers(data: unknown): T2hubPassenger[] {
  const lists: unknown[] = [];
  const collect = (v: unknown, depth = 0) => {
    if (depth > 4 || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      lists.push(...v);
      return;
    }
    const obj = v as Record<string, unknown>;
    for (const k of ["passengers", "data", "results", "items"]) {
      if (Array.isArray(obj[k])) lists.push(...(obj[k] as unknown[]));
    }
    for (const nested of Object.values(obj)) collect(nested, depth + 1);
  };
  collect(data);
  const byId = new Map<string, T2hubPassenger>();
  for (const item of lists) {
    const p = parseT2hubPassenger(item, true);
    if (p) byId.set(p.id, p);
  }
  const single = parseT2hubPassenger(data);
  if (single) byId.set(single.id, single);
  return [...byId.values()];
}

export function t2hubResponseMessage(data: unknown): string | null {
  const m = findMessage(data);
  if (!m) return null;
  // Never echo a provider payload that could contain a key/token/email,
  // and never surface an upstream captcha/Qiwa-site instruction in the
  // t2hub login UI — callers replace it with one clear t2hub error.
  if (/bearer\s+|api[_-]?key|authorization|password|captcha|recaptcha|real qiwa|qiwa site/i.test(m)) return null;
  return m.slice(0, 240);
}

export function t2hubPassengerPath(id: string, action?: "connect" | "otp" | "disconnect" | "connect-token" | "delete"): string {
  const base = `/passengers/${encodeURIComponent(id)}`;
  return action ? `${base}/${action}` : base;
}

// Exact docs error shape: {error:{code,message,...extra}}. Decide by
// code; extras such as passenger_id ride beside code/message.
export function t2hubErrorCode(data: unknown): string {
  if (!isRecord(data) || !isRecord(data.error)) return "";
  return str(data.error.code).toLowerCase();
}

// email_taken (409) may carry the existing passenger_id in the error
// extras — reuse that passenger instead of creating/updating blindly.
export function t2hubErrorPassengerId(data: unknown): string {
  if (!isRecord(data)) return "";
  if (isRecord(data.error)) {
    const id = str(data.error.passenger_id);
    if (id) return id;
  }
  return str(data.passenger_id);
}

// Docs: passenger email/password update is allowed only while
// disconnected. A connected/connecting/otp_required passenger must
// never be updated first ("Disconnect this passenger first") — reuse
// it as-is and let login.status drive connect/OTP/candidate-add.
export function t2hubPassengerUpdateAllowed(
  passenger: Pick<T2hubPassenger, "loginStatus"> | null,
): boolean {
  return passenger?.loginStatus === "disconnected";
}


// Exact docs signal: only login.status=otp_required proves a code
// is required/sent. A bare 202/message never opens the OTP step.
export function t2hubOtpSentSignal(data: unknown): boolean {
  return parseT2hubPassenger(data)?.loginStatus === "otp_required";
}

// Exact docs negative: login.status=failed.
export function t2hubConnectNegative(data: unknown): boolean {
  return parseT2hubPassenger(data)?.loginStatus === "failed";
}

// OTP proof is only a later GET passenger with
// login.status=connected. The OTP POST response/message alone never
// adds a candidate.
export function t2hubOtpNegative(data: unknown): boolean {
  return parseT2hubPassenger(data)?.loginStatus === "failed";
}
export function t2hubOtpAcceptedSignal(data: unknown): boolean {
  return parseT2hubPassenger(data)?.loginStatus === "connected";
}
export function t2hubOtpPayloadRetry(_status: number, _data: unknown): boolean {
  return false;
}

// Candidate delete errors must stay plain operator Banglish: no
// upstream name, credential wording or host detail, so the browser
// sanitizer never replaces the real reason with a generic message
// (the old flow mapped passenger_connected to "connected na", which
// is the opposite of what blocked the delete).
export function t2hubPassengerDeleteFailureMessage(
  r: { status: number; data: unknown },
): string {
  const code = t2hubErrorCode(r.data);
  if (code === "passenger_connected") {
    return "Candidate delete hoi nai — candidate ekhono connected ache. Log out kore abar Delete try koro.";
  }
  if (code === "booking_in_progress") {
    return "Candidate delete hoi nai — candidate er booking/payment ekhono pending ache. Payment complete ba booking sesh/expire hole abar Delete try koro. Pay later dile booking cancel hoi na.";
  }
  if (code === "login_in_progress") {
    return "Candidate delete hoi nai — candidate login ekhono cholche. Kichukkhon wait kore abar Delete try koro.";
  }
  if (["invalid_key", "ip_not_allowed", "api_disabled", "agent_only"].includes(code) ||
      r.status === 401 || r.status === 403) {
    return "Candidate delete hoi nai — Admin Panel theke live data config check kore abar Delete try koro.";
  }
  if (code === "rate_limited" || r.status === 429) {
    return "Candidate delete hoi nai — live service ekhon busy ache. Kichukkhon wait kore abar Delete try koro.";
  }
  if (code === "svp_unavailable" || r.status === 503 || r.status >= 500) {
    return "Candidate delete hoi nai — live service ekhon answer dicche na. Kichukkhon pore abar Delete try koro.";
  }
  if (r.status === 0) {
    return "Candidate delete hoi nai — live service reach kora jay nai. Abar Delete try koro.";
  }
  return "Candidate delete hoi nai — abar Delete try koro.";
}

export type T2hubPassengerDeleteCall = (
  method: "GET" | "POST",
  path: string,
) => Promise<{ status: number; data: unknown }>;

export type T2hubPassengerDeleteResult = "upstream_deleted" | "local_only";

// Exact docs delete order for a linked passenger: delete is refused
// while connected (passenger_connected) or with a Choice Work
// (has_choice_work). Read the live passenger first and disconnect a
// connected/connecting/code-waiting login, confirming disconnected
// by reading the passenger again. Choice Work is not a local-delete
// blocker: skip the upstream delete entirely so the upstream
// passenger and its Choice Work/bill history stay intact, and let
// the caller remove only VEO's local candidate row. Other refusals
// throw the plain delete message and the caller keeps the local row.
// A passenger already gone (404) counts as upstream-deleted.
export async function deleteT2hubPassenger(
  call: T2hubPassengerDeleteCall,
  passengerId: string,
  opts: { pollAttempts?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<T2hubPassengerDeleteResult> {
  const sleep = opts.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const pollAttempts = Math.max(1, opts.pollAttempts ?? 4);
  const needsDisconnect = (p: T2hubPassenger | null) =>
    Boolean(p && (p.connected ||
      ["connected", "connecting", "otp_required"].includes(p.loginStatus)));

  const readPassenger = async (): Promise<T2hubPassenger | null> => {
    const got = await call("GET", t2hubPassengerPath(passengerId));
    if (got.status === 404) return null;
    const passenger = qiwaResponseOk(got) ? parseT2hubPassenger(got.data) : null;
    if (!passenger) throw new Error(t2hubPassengerDeleteFailureMessage(got));
    return passenger;
  };

  const disconnectAndConfirm = async (): Promise<boolean> => {
    const gone = await call("POST", t2hubPassengerPath(passengerId, "disconnect"));
    if (gone.status === 404) return true;
    if (!qiwaResponseOk(gone)) {
      throw new Error(t2hubPassengerDeleteFailureMessage(gone));
    }
    for (let attempt = 0; attempt < pollAttempts; attempt++) {
      if (attempt > 0) await sleep(1000);
      const passenger = await readPassenger();
      if (!passenger) return true;
      if (!needsDisconnect(passenger)) return false;
    }
    throw new Error(
      "Candidate delete hoi nai — candidate ekhono connected ache. Log out kore abar Delete try koro.");
  };

  const current = await readPassenger();
  if (!current) return "upstream_deleted";
  if (current.choiceDone) {
    // Disconnect if needed, but never call upstream delete: that
    // record carries the Choice Work history the bill report needs.
    if (needsDisconnect(current)) await disconnectAndConfirm();
    return "local_only";
  }
  if (needsDisconnect(current) && await disconnectAndConfirm()) {
    return "upstream_deleted";
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    const deleted = await call("POST", t2hubPassengerPath(passengerId, "delete"));
    if (deleted.status === 404 || qiwaResponseOk(deleted)) {
      return "upstream_deleted";
    }
    const code = t2hubErrorCode(deleted.data);
    if (code === "has_choice_work") {
      // Choice Work appeared after the first read. Re-check the
      // login, disconnect if it reconnected, then stop: no second
      // upstream delete, local candidate row only.
      const latest = await readPassenger();
      if (latest && needsDisconnect(latest)) await disconnectAndConfirm();
      return "local_only";
    }
    // Race: the login reconnected between the read and the delete.
    // Disconnect, confirm disconnected, then delete exactly once more.
    if (code === "passenger_connected" && attempt === 0) {
      if (await disconnectAndConfirm()) return "upstream_deleted";
      continue;
    }
    throw new Error(t2hubPassengerDeleteFailureMessage(deleted));
  }
  throw new Error(t2hubPassengerDeleteFailureMessage({ status: 409, data: {} }));
}
