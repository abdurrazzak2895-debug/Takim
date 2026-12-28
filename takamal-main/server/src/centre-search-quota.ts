// Takamol Center + Exam Booking VEO search quota (2026-12-20/21,
// Shahariar): agent/sub-agent starts with 0 searches. The first
// 20 — and every later 20 — are bought from their own VEO balance
// at the Price List "Reset Search Count" price (default ৳100).
// The SAME 20 pool counts Takamol Center Search and the Exam
// Booking date-select centre/session load. Admin is the system
// owner: unlimited, no quota row, no deduction. This is VEO's own
// count — the upstream provider's search count, quota and reset
// price never cross to agent/sub-agent browsers.

export const TAKAMOL_CENTRE_SEARCH_LIMIT = 20;

export type CentreSearchRole = "admin" | "agent" | "sub_agent";

export interface CentreSearchQuotaState {
  /** null = unlimited (admin). */
  searchesLeft: number | null;
  searchLimit: number;
  unlimited: boolean;
  resetPrice: number;
  resetEnabled: boolean;
  balance: number;
}

export function centreSearchUnlimited(role: string): boolean {
  return role === "admin";
}

export function clampCentreSearchesLeft(left: number): number {
  if (!Number.isFinite(left)) return 0;
  return Math.min(
    TAKAMOL_CENTRE_SEARCH_LIMIT,
    Math.max(0, Math.floor(left)),
  );
}

export function centreSearchQuotaState(args: {
  role: string;
  searchesLeft: number | null;
  resetPrice: number;
  resetEnabled: boolean;
  balance: number;
}): CentreSearchQuotaState {
  const unlimited = centreSearchUnlimited(args.role);
  return {
    searchesLeft: unlimited
      ? null
      : clampCentreSearchesLeft(args.searchesLeft ?? 0),
    searchLimit: TAKAMOL_CENTRE_SEARCH_LIMIT,
    unlimited,
    resetPrice: Math.max(0, Math.floor(args.resetPrice)),
    resetEnabled: args.resetEnabled,
    balance: args.balance,
  };
}

export function centreSearchExhaustedMessage(resetPrice: number): string {
  const price = Math.max(0, Math.floor(resetPrice)).toLocaleString("en-US");
  return `Search limit sesh — balance theke ৳${price} diye Search Reset kore ${TAKAMOL_CENTRE_SEARCH_LIMIT} ta search nao.`;
}

/** Exam Booking date-select centre/session load counts the same
 *  pool. One date select can fire sessions + resolve + seat-check
 *  reads for the same combo, and the server seat-search cache
 *  serves that exact combo for 90s — so the same user + category +
 *  city + date inside that window counts once, never per read. A
 *  new date/city/category is a new search and counts again. */
export const EXAM_BOOKING_SEARCH_DEDUPE_MS = 90_000;

export function examBookingSearchComboKey(args: {
  userId: number;
  categoryId: string | number;
  city: string;
  date: string;
}): string {
  return [
    args.userId, String(args.categoryId),
    args.city.trim().toLowerCase(), args.date,
  ].join("|");
}

export function examBookingSearchAlreadyCounted(
  countedAt: number | undefined, now: number,
): boolean {
  return countedAt !== undefined &&
    now - countedAt < EXAM_BOOKING_SEARCH_DEDUPE_MS;
}

export function centreSearchResetChargeKey(
  userId: number,
  resetCount: number,
): string {
  // Distinct from the VEO Agent API reset keys so a Takamol Center
  // reset can never ride on an earlier API-reset ledger row (free).
  return `takamol-centre-reset:${userId}:${resetCount}`;
}
