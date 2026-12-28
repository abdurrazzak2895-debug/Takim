// t2hub upstream system layer (2026-12-20): VEO runs the full
// Takamol flow through the admin-configured t2hub Agent API when
// enabled — login/passengers, centre search, booking prepare/book,
// reschedule, ticket/certificate, account/search quota — with VEO's
// own Qiwa chain as fallback only when upstream is disabled or a
// read-only upstream call cannot answer. Money rules never relax:
// exact selected centre, balance gate before, deduction only on
// strict paid/credit proof tied to the exact reservation. A
// confirmed/booked status alone is never paid proof (free-booking
// bug, 2026-12-19).

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null;
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => {
  if (typeof v === "string") return v.trim();
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return "";
};
const num = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
};
const truthy = (v: unknown): boolean =>
  v === true || v === 1 || (typeof v === "string" && /^(true|yes|1)$/i.test(v.trim()));

function roots(data: unknown): Obj[] {
  const out: Obj[] = [];
  const seen = new Set<Obj>();
  const visit = (v: unknown, depth: number) => {
    const o = obj(v);
    if (!o || seen.has(o) || depth > 4) return;
    seen.add(o); out.push(o);
    for (const k of ["data", "result", "booking", "order", "reservation", "passenger", "account", "item", "ticket", "certificate", "seat", "payment", "charge"])
      visit(o[k], depth + 1);
  };
  visit(data, 0);
  return out;
}
function pick(data: unknown, keys: string[]): unknown {
  for (const r of roots(data)) for (const k of keys) if (r[k] !== undefined && r[k] !== null && r[k] !== "") return r[k];
  return undefined;
}
function pickStr(data: unknown, keys: string[]): string { return str(pick(data, keys)); }
function pickNum(data: unknown, keys: string[]): number | null { return num(pick(data, keys)); }

// ---------- payloads (exact t2hub docs contract) ----------
// No alias retries: a second shape can create a duplicate passenger,
// send another OTP, spend another search, or prepare another booking.
// Callers surface the upstream refusal instead.
export function t2hubPassengerPayload(email: string, password: string): Obj {
  return { email: email.trim().toLowerCase(), password };
}
export function t2hubPassengerPayloadVariants(email: string, password: string): Obj[] {
  return [t2hubPassengerPayload(email, password)];
}
export function t2hubOtpPayload(code: string): Obj {
  return { code };
}
export function t2hubOtpPayloadVariants(code: string): Obj[] {
  return [t2hubOtpPayload(code)];
}
export function t2hubTokenPayloadVariants(token: string): Obj[] {
  return [{ svp_token: token }];
}
export interface T2hubSearchInput {
  categoryId: string | number;
  city: string;
  date: string;
}
export function t2hubSearchPayload(i: T2hubSearchInput): Obj {
  return {
    category_id: /^\d+$/.test(String(i.categoryId)) ? Number(i.categoryId) : i.categoryId,
    city: i.city,
    exam_date: i.date,
  };
}
export function t2hubSearchPayloadVariants(i: T2hubSearchInput): Obj[] {
  return [t2hubSearchPayload(i)];
}
// Exact docs prepare types: appointment = credit appointment,
// appointment_payment = card payment (credits=0), reschedule =
// existing booking move. "new"/"credit" are not docs types.
export type T2hubPrepareType = "appointment" | "appointment_payment" | "reschedule";
export interface T2hubPrepareInput {
  passengerId: string;
  sessionToken: string;
  type: T2hubPrepareType;
  occupationId?: string;
  reservationId?: string | null;
}
export function t2hubPreparePayload(i: T2hubPrepareInput): Obj {
  return {
    passenger_id: /^\d+$/.test(i.passengerId) ? Number(i.passengerId) : i.passengerId,
    session_token: i.sessionToken,
    type: i.type,
    ...(i.type !== "reschedule"
      ? { occupation_id: /^\d+$/.test(i.occupationId ?? "") ? Number(i.occupationId) : i.occupationId }
      : { reservation_id: /^\d+$/.test(i.reservationId ?? "") ? Number(i.reservationId) : i.reservationId }),
  };
}
// Compatibility name for older imports/tests; this is now the exact
// prepare payload, not a city/date/centre booking payload.
export type T2hubBookingInput = T2hubPrepareInput;
export function t2hubBookingPayload(i: T2hubPrepareInput): Obj {
  return t2hubPreparePayload(i);
}
export function t2hubBookingPayloadVariants(i: T2hubPrepareInput): Obj[] {
  return [t2hubPreparePayload(i)];
}

// ---------- account / quota ----------
export interface T2hubAccount {
  balance: number | null; searchesLeft: number | null;
  searchQuota: number | null; searchesUsed: number | null;
  searchResetPrice: number | null; searchPerDay: boolean;
  name: string; email: string;
}
export function parseT2hubAccount(data: unknown): T2hubAccount {
  const root = obj(data);
  const account = obj(root?.data) ?? obj(root?.account) ?? root;
  const searches = obj(account?.searches);
  const agent = obj(account?.agent);
  return {
    balance: num(account?.balance),
    searchesLeft: searches ? num(searches.left) : num(account?.searches_left),
    // Exact docs searches:{limit,used,left,per_day,reset_price}.
    searchQuota: searches ? num(searches.limit ?? searches.quota) : num(account?.search_quota),
    searchesUsed: searches ? num(searches.used) : null,
    searchResetPrice: searches ? num(searches.reset_price) : null,
    searchPerDay: searches ? truthy(searches.per_day) : false,
    name: str(agent?.name) || str(account?.name),
    email: str(account?.email),
  };
}

// ---------- booking order / strict proof ----------
export interface T2hubBookingOrder {
  orderId: string; reservationId: string; status: string;
  centreName: string; centreAddress: string; centreCity: string;
  city: string; date: string; time: string; seats: number | null;
  amount: number | null; paidProof: boolean; creditProof: boolean;
  cancelled: boolean; checkoutId: string; prepareToken: string;
  type: string; chargeStatus: string; errorCode: string; errorMessage: string;
  paymentScriptUrl: string; paymentBrands: string; paymentIntegrity: string;
  payBefore: string; retestDate: string;
}
export function t2hubStrictPaidProof(data: unknown, reservationId: string): { paid: boolean; credit: boolean } {
  if (!reservationId) return { paid: false, credit: false };
  let paid = false, credit = false;
  for (const r of roots(data)) {
    const rid = str(r.reservation_id ?? r.reservationId ?? r.booking_id ?? r.bookingId ?? r.reservation_no);
    const ownId = str(r.id);
    const exact = rid === reservationId || (rid === "" && ownId === reservationId);
    if (!exact && rid !== "") continue;
    const payStatus = str(r.payment_status ?? r.paymentStatus ?? r.payment_state).toLowerCase();
    if (truthy(r.paid) || truthy(r.payment_paid) || truthy(r.is_paid) ||
        ["paid", "payment_success", "payment_completed", "success_paid"].includes(payStatus)) paid = true;
    if (truthy(r.credit_applied) || truthy(r.credit_used) || truthy(r.reservation_credit_used) ||
        payStatus === "credit_applied" || payStatus === "paid_by_credit") credit = true;
    if (truthy(r.has_ticket)) paid = true;
    const ticket = obj(r.ticket);
    if (ticket && str(ticket.reservation_id ?? ticket.reservationId) === reservationId &&
        str(ticket.id ?? ticket.ticket_id) &&
        !/cancel|expired|rejected|void/i.test(str(ticket.status))) paid = true;
  }
  return { paid, credit };
}
export function parseT2hubBookingOrder(data: unknown): T2hubBookingOrder {
  // Exact docs order shape:
  // {order_id,status,type,price,charge:{status},
  //  booking:{reservation_id,status,occupation,center,city,
  //           exam_date,exam_time,choice_work}|null,
  //  payment:{payment_id,amount,currency,checkout_id,script_url,
  //           integrity,brands,pay_before}|null,
  //  error:{code,message}|null}
  // Prepare shape:
  // {prepare_token,expires_at,type,price,retest_date,
  //  seat:{center,city,exam_date,exam_time}}
  // Passenger-bookings rows are flat {reservation_id,status,
  // occupation_id,occupation,center,...}. Read those exact places
  // only: the old deep pick could take booking.status ("reserved")
  // for order status, payment.amount (SAR) for order price, or a
  // nested id for order_id, which left awaiting_payment orders
  // looking blank/stuck in VEO.
  const outer = obj(data);
  const wrapped = obj(outer?.data) ?? obj(outer?.order) ?? obj(outer?.result);
  const root = wrapped && (
    wrapped.order_id !== undefined || wrapped.prepare_token !== undefined ||
    wrapped.reservation_id !== undefined || wrapped.booking !== undefined ||
    wrapped.payment !== undefined || wrapped.seat !== undefined ||
    wrapped.status !== undefined || wrapped.type !== undefined
  ) ? wrapped : outer;
  const booking = obj(root?.booking);
  const payment = obj(root?.payment);
  const seat = obj(root?.seat);
  const charge = obj(root?.charge);
  const errObj = obj(root?.error);
  const reservationId = str(
    booking?.reservation_id ?? booking?.reservationId ??
    root?.reservation_id ?? root?.reservationId ??
    root?.booking_id ?? root?.bookingId ??
    root?.reservation_no ?? root?.booking_no,
  ).replace(/^0+(?=\d)/, "");
  const status = str(root?.status ?? root?.booking_status ?? root?.state);
  const type = str(root?.type);
  const orderId = str(root?.order_id ?? root?.orderId ?? root?.order_no ?? root?.order_number) ||
    // Legacy order-like answers only: a bare id on a passenger
    // booking row is never an order id.
    (!reservationId && /^(processing|awaiting_payment|completed|failed|needs_review)$/i.test(status)
      ? str(root?.id)
      : "");
  const centreObj = obj(booking?.center ?? booking?.centre ?? seat?.center ?? seat?.centre ??
    root?.center ?? root?.centre ?? root?.test_center ?? root?.test_centre);
  const centreName = str(
    booking?.center ?? booking?.centre ?? booking?.centre_name ?? booking?.center_name ??
    booking?.test_center_name ?? booking?.test_centre_name ??
    seat?.center ?? seat?.centre ?? seat?.centre_name ?? seat?.center_name ??
    root?.centre_name ?? root?.center_name ?? root?.test_center_name ??
    root?.test_centre_name ?? root?.center ?? root?.centre,
  ) || str(centreObj?.name);
  const chargeStatus = str(charge?.status).toLowerCase();
  const proof = t2hubStrictPaidProof(data, reservationId);
  // Exact docs completed order: status completed + booking +
  // charge.status charged is the paid/credit proof. Confirmed
  // status alone, awaiting_payment/on_hold and needs_review are not.
  const completedProof = Boolean(reservationId) &&
    status.toLowerCase() === "completed" && chargeStatus === "charged";
  // A reschedule order's booking row can already carry has_ticket
  // from the ORIGINAL booking while the move is still processing.
  // That ticket proves the old booking was paid, never that the
  // date/centre move completed — only completed + charged does.
  const rescheduleProof = type.toLowerCase() === "reschedule"
    ? completedProof
    : null;
  return {
    orderId, reservationId, status,
    centreName,
    centreAddress: str(
      booking?.centre_address ?? booking?.center_address ?? booking?.address ??
      seat?.address ?? root?.centre_address ?? root?.center_address ?? root?.address,
    ) || str(centreObj?.address),
    centreCity: str(
      booking?.centre_city ?? booking?.center_city ?? booking?.test_center_city ??
      seat?.centre_city ?? seat?.center_city ??
      root?.centre_city ?? root?.center_city ?? root?.test_center_city,
    ) || str(centreObj?.city),
    city: str(booking?.city ?? seat?.city ?? root?.city ?? root?.search_city),
    date: str(
      booking?.exam_date ?? booking?.date ?? booking?.test_date ??
      seat?.exam_date ?? seat?.date ??
      root?.exam_date ?? root?.date ?? root?.session_date ??
      root?.test_date ?? root?.available_date,
    ).slice(0, 10),
    time: str(
      booking?.exam_time ?? booking?.time ?? booking?.start_time ??
      seat?.exam_time ?? seat?.time ??
      root?.exam_time ?? root?.time ?? root?.start_time ?? root?.session_time,
    ),
    seats: num(booking?.available_seats ?? seat?.available_seats ??
      root?.available_seats ?? root?.seats ?? root?.remaining_seats),
    amount: num(root?.price ?? root?.amount ?? root?.total ?? root?.fee) ??
      num(payment?.amount),
    paidProof: rescheduleProof ?? (proof.paid || completedProof),
    creditProof: rescheduleProof ?? (proof.credit || (completedProof && type !== "appointment_payment")),
    cancelled: /cancel|withdraw|expired|rejected/i.test(status),
    checkoutId: str(payment?.checkout_id ?? payment?.checkoutId ??
      root?.checkout_id ?? root?.checkoutId),
    prepareToken: str(root?.prepare_token ?? root?.prepareToken),
    type, chargeStatus,
    errorCode: str(errObj?.code), errorMessage: str(errObj?.message),
    paymentScriptUrl: str(payment?.script_url ?? root?.script_url),
    paymentBrands: str(payment?.brands ?? root?.brands),
    paymentIntegrity: str(payment?.integrity ?? root?.integrity),
    payBefore: str(payment?.pay_before ?? root?.pay_before),
    retestDate: str(root?.retest_date).slice(0, 10),
  };
}

// Merge a later exact order read over the book/prepare answer.
// A processing read carries booking:null/payment:null; an
// awaiting_payment read carries payment but still no reservation;
// a completed read carries booking but payment:null. Blank fields
// from the newer read must never erase ids/checkout/centre already
// proven by an earlier read of the SAME order.
export function mergeT2hubBookingOrder(
  current: T2hubBookingOrder,
  read: T2hubBookingOrder,
): T2hubBookingOrder {
  return {
    ...current, ...read,
    orderId: read.orderId || current.orderId,
    reservationId: read.reservationId || current.reservationId,
    status: read.status || current.status,
    centreName: read.centreName || current.centreName,
    centreAddress: read.centreAddress || current.centreAddress,
    centreCity: read.centreCity || current.centreCity,
    city: read.city || current.city,
    date: read.date || current.date,
    time: read.time || current.time,
    seats: read.seats ?? current.seats,
    amount: read.amount ?? current.amount,
    paidProof: current.paidProof || read.paidProof,
    creditProof: current.creditProof || read.creditProof,
    cancelled: current.cancelled || read.cancelled,
    checkoutId: read.checkoutId || current.checkoutId,
    prepareToken: read.prepareToken || current.prepareToken,
    type: read.type || current.type,
    chargeStatus: read.chargeStatus || current.chargeStatus,
    errorCode: read.errorCode || current.errorCode,
    errorMessage: read.errorMessage || current.errorMessage,
    paymentScriptUrl: read.paymentScriptUrl || current.paymentScriptUrl,
    paymentBrands: read.paymentBrands || current.paymentBrands,
    paymentIntegrity: read.paymentIntegrity || current.paymentIntegrity,
    payBefore: read.payBefore || current.payBefore,
    retestDate: read.retestDate || current.retestDate,
  };
}

export function t2hubOrderErrorId(data: unknown): string {
  const root = obj(data);
  const err = obj(root?.error);
  return str(err?.order_id ?? err?.orderId ?? root?.order_id ?? root?.orderId);
}

// Booking-step failures in plain operator words. Decide by exact
// error.code: booking_in_progress is NOT a candidate-login problem
// (the old login-worded mapping said "Candidate login ekhono
// cholche" while a booking order was processing, so the operator
// retried into the same lock and the payment page never opened).
export function t2hubBookingFailureMessage(
  r: { status: number; data: unknown },
  step = "booking",
): string {
  const root = obj(r.data);
  const err = obj(root?.error);
  const code = str(err?.code).toLowerCase();
  const saidRaw = str(err?.message);
  const said = saidRaw && !/t2hub|bearer|api[_-]?key|authorization|password|captcha|recaptcha/i.test(saidRaw)
    ? saidRaw.slice(0, 240)
    : "";
  switch (code) {
    case "booking_in_progress":
      return "Booking ekhono cholche — abar Reserve dio na. Kichukkhon wait kore Booking Info / payment status check koro; confirm holei payment page ba ticket khulbe.";
    case "login_in_progress":
      return "Candidate login ekhono cholche. Kichukkhon wait kore abar try koro.";
    case "not_connected":
      return "Candidate connected na — abar Sign in kore latest code verify koro. Booking/payment/credit hoi nai.";
    case "no_credits":
      return "Candidate credit nai — card payment booking lagbe. Booking hoi nai.";
    case "has_credits":
      return "Candidate credit ache — credit booking diye try koro. Card booking hoi nai.";
    case "seat_taken":
      return "Selected seat ekhon ar nai — session abar search kore exact centre select koro. Booking/payment/credit hoi nai.";
    case "cannot_reschedule":
      return "Ei booking reschedule hobe na — Booking Info theke can_reschedule check koro.";
    case "cannot_cancel":
      return "Ei booking cancel hobe na — Booking Info theke can_cancel check koro.";
    case "insufficient_balance":
      return "Balance kom — booking charge cover hoi nai. Balance add kore abar try koro.";
    case "booking_disabled":
      return "Booking ekhon disabled ache — kichukkhon pore abar try koro.";
    case "prepare_expired":
      return "Selected session hold sesh — session abar search kore Reserve koro. Booking/payment/credit hoi nai.";
    case "price_changed":
      return "Booking price change hoiche — session abar select kore notun price dekhe Confirm koro. Booking hoi nai.";
    case "already_ordered":
      return "Ei booking order agei toiri hoiche — abar Reserve dio na, payment status check koro.";
    case "outcome_unknown":
    case "payment_not_confirmed":
      return "Booking result ekhono confirm na — abar booking/payment dio na. Payment status check cholche.";
    case "payment_failed":
      return "Payment complete hoi nai — booking confirm hoi nai, taka kata hoi nai. Session abar search kore try koro.";
    case "svp_refused":
      return said
        ? `Booking accept hoi nai: ${said}`
        : "Booking accept hoi nai — candidate/occupation/date check kore abar try koro.";
    case "rate_limited":
      return "Booking service ekhon busy ache — kichukkhon wait kore abar try koro.";
    case "svp_unavailable":
      return "Booking service ekhon answer dicche na — kichukkhon pore abar try koro.";
    case "account_locked":
      return "Candidate account ekhon locked ache. Kichukkhon wait kore abar Sign in koro.";
    default:
      break;
  }
  if (r.status === 429) return "Booking service ekhon busy ache — kichukkhon wait kore abar try koro.";
  if (r.status === 0) return "Booking service reach kora jay nai — abar booking dio na, age payment status check koro.";
  if (r.status >= 500) return "Booking service ekhon answer dicche na — abar booking dio na, age payment status check koro.";
  return said
    ? `Booking ${step} hoi nai: ${said}`
    : "Booking complete hoi nai — session abar search kore try koro.";
}
export function t2hubCentreExact(selected: string | null | undefined, actual: string | null | undefined): boolean {
  const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const a = norm(selected), b = norm(actual);
  return Boolean(a && b && a === b);
}

// ---------- passenger bookings -> Booking Info cards ----------
export interface T2hubBookingCard {
  bookingNo: string; occupation: string | null; occupationId: string | null;
  occupationCode: string | null;
  languageCode: string | null; status: string | null; testDate: string | null;
  testTime: string | null; testCenter: string | null; city: string | null;
  testResult: string | null; paid: boolean; confirmed: boolean;
  cancelled: boolean; ticketAvailable: boolean; certificateAvailable: boolean;
  canReschedule: boolean; canCancel: boolean; choiceWork: boolean;
  visible: boolean;
  availableSeats: number | null;
}
export function parseT2hubBookingCards(data: unknown): T2hubBookingCard[] {
  const root = obj(data);
  const lists = [data, root?.data, root?.bookings, root?.reservations, root?.items,
    obj(root?.data)?.bookings, obj(root?.data)?.items];
  const items: Obj[] = [];
  for (const l of lists) for (const it of arr(l)) { const o = obj(it); if (o) items.push(o); }
  const seen = new Set<string>(); const out: T2hubBookingCard[] = [];
  for (const it of items) {
    const order = parseT2hubBookingOrder(it);
    // Exact passenger-bookings identity is reservation_id. An
    // order_id is a different id and must never be sent to the
    // ticket/certificate endpoint as a reservation.
    const bookingNo = str(it.reservation_id).replace(/^0+(?=\d)/, "");
    if (!bookingNo || seen.has(bookingNo)) continue;
    seen.add(bookingNo);
    // Exact docs passenger-bookings row: {reservation_id,status,
    // occupation_id,occupation,center,city,exam_date,exam_time,
    // result,choice_work,can_reschedule,can_cancel,has_ticket,
    // has_certificate}. It carries no paid flag — has_ticket is the
    // ticket evidence and the can_* booleans gate actions. The old
    // parser required a paid flag docs never sends, so every real
    // reserved booking was filtered out of Booking Info, and the
    // string `center` was missed entirely.
    const rawResult = pickStr(it, ["test_result", "result", "exam_result"]);
    const result = !rawResult || /^pending$/i.test(rawResult) ? null : rawResult;
    const status = (order.status || "").toLowerCase();
    const hasTicket = truthy(it.has_ticket);
    const hasCertificate = truthy(it.has_certificate);
    const completed = /complete|passed|failed/.test(status) ||
      /^pass(ed)?$|^fail(ed)?$/i.test(rawResult);
    const paid = order.paidProof || order.creditProof || hasTicket || completed;
    const liveStatus = /^(reserved|confirmed|booked|scheduled|completed|cancelled|canceled)$/.test(status);
    out.push({
      bookingNo,
      occupation: pickStr(it, ["occupation", "occupation_name", "category_name"]) || null,
      occupationId: pickStr(it, ["occupation_id", "occupationId"]) || null,
      occupationCode: pickStr(it, ["occupation_key", "occupation_code", "code"]) || null,
      languageCode: pickStr(it, ["language_code", "language"]) || null,
      status: order.status || null,
      testDate: order.date || null, testTime: order.time || null,
      testCenter: order.centreName || null,
      city: order.centreCity || order.city || null,
      testResult: result, paid,
      confirmed: !order.cancelled && (paid || liveStatus),
      cancelled: order.cancelled,
      // Docs gate download buttons on these exact booleans only:
      // paid/completed/passed alone does not prove a file exists.
      ticketAvailable: hasTicket && !order.cancelled,
      certificateAvailable: hasCertificate && !order.cancelled,
      canReschedule: truthy(it.can_reschedule) && !order.cancelled,
      canCancel: truthy(it.can_cancel) && !order.cancelled,
      choiceWork: truthy(it.choice_work),
      // Live rows show like the Qiwa dashboard; bare draft/pending
      // rows with no ticket/result stay hidden.
      visible: order.cancelled || liveStatus || hasTicket ||
        hasCertificate || completed,
      availableSeats: order.seats,
    });
  }
  return out;
}
export function parseT2hubCredits(data: unknown): number | null {
  return pickNum(data, ["credits", "reservation_credits", "credit", "credits_left", "reschedule_credits"]);
}
// PDF from JSON body (base64 fields). Binary bodies handled by caller.
export function t2hubPdfBase64(data: unknown): string {
  const b64 = pickStr(data, ["pdf_base64", "base64", "pdf", "content"]);
  if (!b64) return "";
  const clean = b64.replace(/^data:application\/pdf;base64,/, "");
  try {
    const bytes = Buffer.from(clean, "base64");
    return bytes.length > 4 && bytes.subarray(0, 4).toString("latin1") === "%PDF" ? clean : "";
  } catch { return ""; }
}
export function t2hubValidationFailure(status: number, data: unknown): boolean {
  if (![400, 404, 405, 409, 422].includes(status)) return false;
  const msg = JSON.stringify(data ?? "").toLowerCase();
  return !/captcha|recaptcha|wrong password|invalid credential|unauthorized|forbidden|rate limit|too many/.test(msg);
}


// ---------- ticket / certificate PDF charge flow ----------
// Exact docs: GET /passengers/{id}/bookings/{reservation_id}/ticket
// (or /certificate), optional ?accept_charge=1. Free when booked via
// t2hub/Choice Work; otherwise first answer is charge_required with
// price/sub_agent_price and only an explicit operator confirm may
// repeat with accept_charge=1. PDF answers carry X-Charged.
export type T2hubPdfKind = "ticket" | "certificate";
export function t2hubPdfPath(
  passengerId: string,
  reservationId: string,
  kind: T2hubPdfKind,
  acceptCharge = false,
): string {
  const path = `/passengers/${encodeURIComponent(passengerId)}/bookings/${encodeURIComponent(reservationId)}/${kind}`;
  return acceptCharge ? `${path}?accept_charge=1` : path;
}
export interface T2hubChargeRequired {
  price: number | null;
  subAgentPrice: number | null;
}
export function parseT2hubChargeRequired(
  status: number,
  data: unknown,
): T2hubChargeRequired | null {
  const root = obj(data);
  const error = obj(root?.error);
  const code = str(error?.code) || str(root?.code);
  if (code !== "charge_required" && status !== 402) return null;
  if (code && code !== "charge_required") return null;
  return {
    price: num(error?.price ?? root?.price),
    subAgentPrice: num(error?.sub_agent_price ?? root?.sub_agent_price),
  };
}
export function t2hubPdfFailureMessage(
  status: number,
  data: unknown,
  kind: T2hubPdfKind,
): string {
  const root = obj(data);
  const error = obj(root?.error);
  const code = str(error?.code) || str(root?.code);
  const label = kind === "ticket" ? "Ticket" : "Certificate";
  if (code === "not_connected" || status === 409 && code === "passenger_connected") {
    return "Candidate connected na — abar Sign in kore latest code verify koro, tarpor download koro.";
  }
  if (code === "not_available") {
    return `${label} ekhono available na — booking info refresh kore pore abar try koro.`;
  }
  if (code === "insufficient_balance" || status === 402) {
    return `${label} charge er jonno balance kom — balance add kore abar download try koro. Charge hoi nai.`;
  }
  if (code === "not_found" || status === 404) {
    return `${label} booking khuje paoa jay nai — Booking Info refresh kore exact booking theke download koro.`;
  }
  if (code === "rate_limited" || status === 429) {
    return "Live service ekhon busy ache — kichukkhon wait kore abar download try koro.";
  }
  if (code === "svp_unavailable" || status === 503 || status >= 500) {
    return "Live service ekhon answer dicche na — kichukkhon pore abar download try koro.";
  }
  if (status === 0) return "Live service reach kora jay nai — abar download try koro.";
  if (status === 401 || status === 403) {
    return "Live data config Admin Panel theke check koro, tarpor abar download koro.";
  }
  const said = str(error?.message) || str(root?.message);
  const clean = said && !/t2hub|password|otp|secret|bearer/i.test(said)
    ? said.replace(/\s+/g, " ").slice(0, 180)
    : "";
  return clean ? `${label} download hoi nai: ${clean}` : `${label} download hoi nai — pore abar try koro.`;
}
