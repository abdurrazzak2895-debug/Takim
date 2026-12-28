// Imported from the operator-supplied Postman collection
// "T2 Hub Agent API" (2026-12-20): every folder/request, method,
// path/query template, header set and JSON body template below is
// the collection's own. Example credential/personal values from the
// file were NOT imported - they are {{variables}} filled at runtime
// on the server only. Auth is the collection's Bearer {{api_key}}.
export interface T2hubPostmanRequestDef {
  id: string; folder: string; name: string; method: string;
  path: string; headers: string[]; body: unknown;
}
export const T2HUB_POSTMAN_BASE_URL = "https://t2hub.app/api/takamol/agent/v1";
export const T2HUB_POSTMAN_REQUESTS: T2hubPostmanRequestDef[] = [
  {
    "id": "account-balance-prices-and-searches-left",
    "folder": "Account",
    "name": "Balance, prices and searches left",
    "method": "GET",
    "path": "/account",
    "headers": [
      "Accept"
    ],
    "body": null
  },
  {
    "id": "account-transaction-report",
    "folder": "Account",
    "name": "Transaction report",
    "method": "GET",
    "path": "/transactions",
    "headers": [
      "Accept"
    ],
    "body": null
  },
  {
    "id": "account-choice-works",
    "folder": "Account",
    "name": "Choice Works",
    "method": "GET",
    "path": "/choice-works",
    "headers": [
      "Accept"
    ],
    "body": null
  },
  {
    "id": "account-bill-report",
    "folder": "Account",
    "name": "Bill report",
    "method": "GET",
    "path": "/bill-report",
    "headers": [
      "Accept"
    ],
    "body": null
  },
  {
    "id": "sub-agents-sub-agent-balances",
    "folder": "Sub-agents",
    "name": "Sub-agent balances",
    "method": "GET",
    "path": "/sub-agent-monitoring",
    "headers": [
      "Accept"
    ],
    "body": null
  },
  {
    "id": "sub-agents-add-a-sub-agent",
    "folder": "Sub-agents",
    "name": "Add a sub-agent",
    "method": "POST",
    "path": "/sub-agents",
    "headers": [
      "Accept",
      "Content-Type"
    ],
    "body": {
      "name": "{{name}}",
      "mobile": "{{mobile}}",
      "external_ref": "{{external_ref}}",
      "prices": {
        "choice_work": 100,
        "certificate": 3,
        "three_fail_pay": 0,
        "reset_search": 100,
        "passport_ocr": 3,
        "svp_registration": 17,
        "svp_auto_payment": 11200,
        "result_marksheet": 0,
        "only_app_payment": 20
      }
    }
  },
  {
    "id": "sub-agents-list-sub-agents",
    "folder": "Sub-agents",
    "name": "List sub-agents",
    "method": "GET",
    "path": "/sub-agents",
    "headers": [
      "Accept"
    ],
    "body": null
  },
  {
    "id": "sub-agents-one-sub-agent",
    "folder": "Sub-agents",
    "name": "One sub-agent",
    "method": "GET",
    "path": "/sub-agents/{{sub_agent}}",
    "headers": [
      "Accept"
    ],
    "body": null
  },
  {
    "id": "sub-agents-change-a-sub-agent",
    "folder": "Sub-agents",
    "name": "Change a sub-agent",
    "method": "POST",
    "path": "/sub-agents/{{sub_agent}}",
    "headers": [
      "Accept",
      "Content-Type"
    ],
    "body": {
      "name": "{{name}}"
    }
  },
  {
    "id": "sub-agents-add-balance-to-a-sub-agent",
    "folder": "Sub-agents",
    "name": "Add balance to a sub-agent",
    "method": "POST",
    "path": "/sub-agents/{{sub_agent}}/balance",
    "headers": [
      "Accept",
      "Idempotency-Key",
      "Content-Type"
    ],
    "body": {
      "amount": 1000
    }
  },
  {
    "id": "lists-occupations",
    "folder": "Lists",
    "name": "Occupations",
    "method": "GET",
    "path": "/occupations",
    "headers": [
      "Accept"
    ],
    "body": null
  },
  {
    "id": "lists-cities-and-dates-with-seats",
    "folder": "Lists",
    "name": "Cities and dates with seats",
    "method": "GET",
    "path": "/available-dates?category_id={{category_id}}",
    "headers": [
      "Accept"
    ],
    "body": null
  },
  {
    "id": "lists-exam-result",
    "folder": "Lists",
    "name": "Exam result",
    "method": "GET",
    "path": "/result-check?passport_number={{passport_number}}&occupation_key={{occupation_key}}",
    "headers": [
      "Accept"
    ],
    "body": null
  },
  {
    "id": "seat-search-search-seats",
    "folder": "Seat search",
    "name": "Search seats",
    "method": "POST",
    "path": "/searches",
    "headers": [
      "Accept",
      "Content-Type"
    ],
    "body": {
      "category_id": "{{category_id}}",
      "city": "{{city}}",
      "exam_date": "{{exam_date}}"
    }
  },
  {
    "id": "seat-search-result-of-a-search",
    "folder": "Seat search",
    "name": "Result of a search",
    "method": "GET",
    "path": "/searches/{{search_id}}",
    "headers": [
      "Accept"
    ],
    "body": null
  },
  {
    "id": "seat-search-buy-a-new-search-count",
    "folder": "Seat search",
    "name": "Buy a new search count",
    "method": "POST",
    "path": "/searches/reset",
    "headers": [
      "Accept",
      "Content-Type"
    ],
    "body": {}
  },
  {
    "id": "passengers-and-svp-login-list-passengers",
    "folder": "Passengers and SVP login",
    "name": "List passengers",
    "method": "GET",
    "path": "/passengers",
    "headers": [
      "Accept"
    ],
    "body": null
  },
  {
    "id": "passengers-and-svp-login-add-a-passenger",
    "folder": "Passengers and SVP login",
    "name": "Add a passenger",
    "method": "POST",
    "path": "/passengers",
    "headers": [
      "Accept",
      "Content-Type"
    ],
    "body": {
      "email": "{{email}}",
      "password": "{{password}}",
      "external_ref": "{{external_ref}}"
    }
  },
  {
    "id": "passengers-and-svp-login-add-a-passenger-with-an-svp-token",
    "folder": "Passengers and SVP login",
    "name": "Add a passenger with an SVP token",
    "method": "POST",
    "path": "/passengers/token",
    "headers": [
      "Accept",
      "Content-Type"
    ],
    "body": {
      "svp_token": "{{svp_token}}",
      "external_ref": "{{external_ref}}"
    }
  },
  {
    "id": "passengers-and-svp-login-one-passenger-with-the-login-status",
    "folder": "Passengers and SVP login",
    "name": "One passenger, with the login status",
    "method": "GET",
    "path": "/passengers/{{passenger_id}}",
    "headers": [
      "Accept"
    ],
    "body": null
  },
  {
    "id": "passengers-and-svp-login-change-a-passenger",
    "folder": "Passengers and SVP login",
    "name": "Change a passenger",
    "method": "POST",
    "path": "/passengers/{{passenger_id}}",
    "headers": [
      "Accept",
      "Content-Type"
    ],
    "body": {
      "external_ref": "{{external_ref}}"
    }
  },
  {
    "id": "passengers-and-svp-login-delete-a-passenger",
    "folder": "Passengers and SVP login",
    "name": "Delete a passenger",
    "method": "POST",
    "path": "/passengers/{{passenger_id}}/delete",
    "headers": [
      "Accept",
      "Content-Type"
    ],
    "body": {}
  },
  {
    "id": "passengers-and-svp-login-start-the-svp-login",
    "folder": "Passengers and SVP login",
    "name": "Start the SVP login",
    "method": "POST",
    "path": "/passengers/{{passenger_id}}/connect",
    "headers": [
      "Accept",
      "Content-Type"
    ],
    "body": {}
  },
  {
    "id": "passengers-and-svp-login-send-the-otp-code",
    "folder": "Passengers and SVP login",
    "name": "Send the OTP code",
    "method": "POST",
    "path": "/passengers/{{passenger_id}}/otp",
    "headers": [
      "Accept",
      "Content-Type"
    ],
    "body": {
      "code": "{{code}}"
    }
  },
  {
    "id": "passengers-and-svp-login-connect-a-passenger-with-an-svp-token",
    "folder": "Passengers and SVP login",
    "name": "Connect a passenger with an SVP token",
    "method": "POST",
    "path": "/passengers/{{passenger_id}}/connect-token",
    "headers": [
      "Accept",
      "Content-Type"
    ],
    "body": {
      "svp_token": "{{svp_token}}"
    }
  },
  {
    "id": "passengers-and-svp-login-log-out-of-svp",
    "folder": "Passengers and SVP login",
    "name": "Log out of SVP",
    "method": "POST",
    "path": "/passengers/{{passenger_id}}/disconnect",
    "headers": [
      "Accept",
      "Content-Type"
    ],
    "body": {}
  },
  {
    "id": "booking-bookings-at-svp",
    "folder": "Booking",
    "name": "Bookings at SVP",
    "method": "GET",
    "path": "/passengers/{{passenger_id}}/bookings",
    "headers": [
      "Accept"
    ],
    "body": null
  },
  {
    "id": "booking-prepare-credit-booking-hold-the-seat",
    "folder": "Booking",
    "name": "Prepare: credit booking & hold the seat",
    "method": "POST",
    "path": "/bookings/prepare",
    "headers": [
      "Accept",
      "Content-Type"
    ],
    "body": {
      "passenger_id": "{{passenger_id}}",
      "session_token": "{{session_token}}",
      "type": "appointment",
      "occupation_id": "{{occupation_id}}"
    }
  },
  {
    "id": "booking-prepare-a-reschedule-hold-the-seat",
    "folder": "Booking",
    "name": "Prepare a reschedule & hold the seat",
    "method": "POST",
    "path": "/bookings/prepare",
    "headers": [
      "Accept",
      "Content-Type"
    ],
    "body": {
      "passenger_id": "{{passenger_id}}",
      "session_token": "{{session_token}}",
      "type": "reschedule",
      "reservation_id": "{{reservation_id}}"
    }
  },
  {
    "id": "booking-prepare-new-appointment-payment-hold-the-seat",
    "folder": "Booking",
    "name": "Prepare: new appointment payment & hold the seat",
    "method": "POST",
    "path": "/bookings/prepare",
    "headers": [
      "Accept",
      "Content-Type"
    ],
    "body": {
      "passenger_id": "{{passenger_id}}",
      "session_token": "{{session_token}}",
      "type": "appointment_payment",
      "occupation_id": "{{occupation_id}}"
    }
  },
  {
    "id": "booking-book-or-reschedule",
    "folder": "Booking",
    "name": "Book or reschedule",
    "method": "POST",
    "path": "/bookings",
    "headers": [
      "Accept",
      "Idempotency-Key",
      "Content-Type"
    ],
    "body": {
      "prepare_token": "{{prepare_token}}"
    }
  },
  {
    "id": "booking-result-of-a-booking",
    "folder": "Booking",
    "name": "Result of a booking",
    "method": "GET",
    "path": "/bookings/{{order_id}}",
    "headers": [
      "Accept"
    ],
    "body": null
  },
  {
    "id": "booking-cancel-a-booking",
    "folder": "Booking",
    "name": "Cancel a booking",
    "method": "POST",
    "path": "/passengers/{{passenger_id}}/bookings/{{reservation_id}}/cancel",
    "headers": [
      "Accept",
      "Content-Type"
    ],
    "body": {
      "reason": "{{reason}}"
    }
  },
  {
    "id": "booking-ticket-pdf",
    "folder": "Booking",
    "name": "Ticket PDF",
    "method": "GET",
    "path": "/passengers/{{passenger_id}}/bookings/{{reservation_id}}/ticket",
    "headers": [
      "Accept"
    ],
    "body": null
  },
  {
    "id": "booking-certificate-pdf",
    "folder": "Booking",
    "name": "Certificate PDF",
    "method": "GET",
    "path": "/passengers/{{passenger_id}}/bookings/{{reservation_id}}/certificate",
    "headers": [
      "Accept"
    ],
    "body": null
  }
];

export type T2hubPostmanVars = Record<string, string | number | null | undefined>;

function fillTemplate(value: unknown, vars: T2hubPostmanVars): unknown {
  if (typeof value === "string") {
    const whole = value.match(/^\{\{(\w+)\}\}$/);
    if (whole) {
      const v = vars[whole[1]!];
      return v === undefined || v === null ? value : v;
    }
    return value.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => {
      const v = vars[k];
      return v === undefined || v === null ? `{{${k}}}` : encodeURIComponent(String(v));
    });
  }
  if (Array.isArray(value)) return value.map((v) => fillTemplate(v, vars));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => [k, fillTemplate(v, vars)]));
  }
  return value;
}

export function t2hubPostmanRequest(id: string): T2hubPostmanRequestDef | null {
  return T2HUB_POSTMAN_REQUESTS.find((r) => r.id === id) ?? null;
}

// Match a live server call (method + concrete path) back to its
// imported collection request, so existing call sites run the exact
// Postman request (headers/body) instead of a hand-written shape.
export function matchT2hubPostmanRequest(method: string, path: string): T2hubPostmanRequestDef | null {
  const clean = path.split("?")[0]!.replace(/\/+$/, "") || "/";
  const parts = clean.split("/").filter(Boolean);
  for (const r of T2HUB_POSTMAN_REQUESTS) {
    if (r.method !== method.toUpperCase()) continue;
    const tpl = (r.path.split("?")[0]!.replace(/\/+$/, "") || "/").split("/").filter(Boolean);
    if (tpl.length !== parts.length) continue;
    if (tpl.every((seg, i) => /^\{\{\w+\}\}$/.test(seg) || seg === parts[i])) return r;
  }
  return null;
}

export interface BuiltT2hubRequest {
  url: string;
  init: { method: string; headers: Record<string, string>; body?: string };
  def: T2hubPostmanRequestDef | null;
}

// Build the exact imported request. Runtime values only: apiKey in
// the Bearer header, variables in path/body, Idempotency-Key where
// the collection carries one. POSTs with an empty collection body
// send {} with Content-Type exactly as Postman does (connect,
// disconnect, delete, searches/reset).
export function buildT2hubPostmanRequest(args: {
  baseUrl: string; apiKey: string;
  def?: T2hubPostmanRequestDef | null;
  method: string; path: string; body?: unknown;
  vars?: T2hubPostmanVars;
  subAgent?: string | number | null;
  idempotencyKey?: string;
}): BuiltT2hubRequest {
  const def = args.def ?? matchT2hubPostmanRequest(args.method, args.path);
  const method = args.method.toUpperCase();
  const headers: Record<string, string> = { Accept: "application/json" };
  headers.Authorization = `Bearer ${args.apiKey}`;
  if (args.subAgent !== null && args.subAgent !== undefined &&
      String(args.subAgent).trim() && def?.folder !== "Sub-agents") {
    headers["X-Sub-Agent"] = String(args.subAgent).trim();
  }
  if (def?.headers.includes("Idempotency-Key") || args.idempotencyKey?.trim()) {
    headers["Idempotency-Key"] = args.idempotencyKey?.trim() || crypto.randomUUID();
  }
  const init: BuiltT2hubRequest["init"] = { method, headers };
  if (method !== "GET") {
    headers["Content-Type"] = "application/json";
    const body = args.body !== undefined ? args.body
      : def ? fillTemplate(def.body ?? {}, args.vars ?? {}) : {};
    init.body = JSON.stringify(body ?? {});
  }
  const base = args.baseUrl.replace(/\/+$/, "");
  const path = args.path.startsWith("/") ? args.path : `/${args.path}`;
  return { url: `${base}${path}`, init, def };
}
