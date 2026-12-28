# VEO GLOBAL Dashboard

Standalone (Railway-ready) build of the VEO GLOBAL Dashboard, published from Muse on 2026-12-05.

## Branding — VEO GLOBAL

- Name: **VEO GLOBAL**, tagline *"Connecting Talent, Building Futures"*.
- Main colours: dark navy blue **#0B2A5B** (primary) and deep navy **#0A1F45**, with dark sky blue **#0EA5E9** as the accent (no light sky blue). Font: Nunito for now — a different font is to be confirmed by the user.
- Login page: full-page navy gradient with sky-blue glow, centred white glass card, sky-blue globe mark, "VEO GLOBAL" wordmark (white + sky blue) and tagline, Log In / Create Account tabs, rounded pill inputs and a navy primary button.
- The logo is rendered as text/SVG in code (no image file is bundled).

## What this is

- Agent Panel and Admin Panel are fully separate — no switcher between them.
- An agent login goes only to the Agent Panel, an admin login goes only to the Admin Panel.
- Agent dashboard: Balance, Rate, Loan Balance, Total Billed, Total Paid, Balance Due, SVP Auto Payment and Pax Ready cards, Takamol Entry, SVP Registration, Choice Works, Bill / Transaction Reports, Payments Request, Card Management, Price List, Takamol Center and Tutorial (view-only).
- Admin Panel: Overview & Sub Agents, Staff Users, All Takamol Entries, All SVP Registrations, Payment Approvals, All Transactions, Manage Centers, Manage Price List, Manage Tutorials, Manage Choice Works and Notice Manager.
- Accounts register and log in with a mobile number + password. Bangladesh `01...` and `+880...` are the same account; international numbers use `+country` format. No SMS verification is performed. Username-only legacy accounts cannot log in. First account created becomes admin, later accounts are agents.

## Deploy on Railway

1. In Railway, create a new project from this GitHub repo (`Ahmed-joy/veoglobalproject`).
2. Railway detects Bun (`bun.lock`) and uses `railway.json`:
   - Build: `bun install && bun run build`
   - Start: `bun run start`
   - Healthcheck: `GET /health`
3. No environment variables are required for normal use. Data is stored in a SQLite file at
   `./data/app.db` inside the service (created on first start; migrations in
   `drizzle/*.sql` run automatically). Set `DATABASE_PATH` to use a different
   SQLite file location. Note: Railway's filesystem is ephemeral — redeploys
   keep the volume only if you attach a Railway Volume to the service and
   point `DATABASE_PATH` at it (e.g. `/data/app.db`).
4. Open the Railway URL, create the first account — it becomes the admin —
   then add centers, prices and agents.

For the optional n8n real-reservation pre-payment check, import
`n8n/real-reservation-pre-payment-check.json` and configure
`N8N_PRE_PAYMENT_CHECK_URL`, `N8N_PRE_PAYMENT_CHECK_USERNAME`, and
`N8N_PRE_PAYMENT_CHECK_PASSWORD` on the server. Set
`N8N_PRE_PAYMENT_CHECK_REQUIRED=true` to fail closed when n8n is unavailable or
misconfigured. Without the URL and required flag, existing payment behavior is
unchanged. See [`n8n/README.md`](../n8n/README.md) for the full setup and
verified-snapshot data flow.

To enable Browser Use as a Qiwa CAPTCHA fallback, set `BROWSER_USE_API_KEY`
in the server environment (Railway Variables for deployments). Browser Use is
asked only to solve a visible CAPTCHA and return its response token; it never
receives the Qiwa email, password, OTP, or access token. VEO submits that token
to Qiwa with its existing login request. CAPTCHA tokens may be bound to the
browser session or IP, and Qiwa may reject a token obtained this way; in that
case, use the existing manual Qiwa flow. Browser Use cloud-browser and agent
usage is billed by Browser Use.


## Run locally

```bash
bun install
bun run build
bun run start   # listens on $PORT, default 3000; GET /health returns {"ok":true}
```

## How it works

- Exam Booking searches the selected active Qiwa candidate live after
  occupation, city, date and language are selected; an Admin Session Load CSV
  is optional, not required. For Qiwa load-balancer placeholders, selecting a
  live result can create a temporary seat hold to confirm its assigned
  centre/time; the hold expires automatically and does not book or pay.
- `server/index.ts` — Bun server: serves `client/dist`, dispatches
  `POST /api/actions` (`{action, args}`) to the action registry.
- `server/src/actions.ts` — all 51 actions: auth (salted SHA-256 passwords,
  session tokens re-validated on every call), centers, prices, tutorials,
  Takamol entries, SVP registrations, choice works, payment requests,
  transactions, cards, notices, users, settings, admin overview. Money is
  BDT integers; balance changes only through recorded transactions.
- `server/src/db.ts` — SQLite via `bun:sqlite` + drizzle-orm, migrations
  tracked so restarts never re-run them.
- `server/src/sdk.ts` — small local layer replacing the Muse-only
  `@hatch/space-sdk` (zod `defineAction`, `Ctx`, `invalidateQueries`).
- `client/src/api.ts` — fetch-based typed RPC client.
- `client/src/fields.ts` — form-field props copied from the zod schemas
  (replaces the SDK `actionFields` macro).
- `client/build.mjs` — Bun.build for JS + Tailwind CSS v4 CLI for CSS.

## Files

- `client/src/App.tsx` — full dashboard UI (Agent + Admin panels)
- `server/src/actions.ts` — server actions / data logic
- `server/src/schema.ts` — database schema
- `drizzle/` — database migrations
- `railway.json`, `Dockerfile` — Railway (Nixpacks, primary) and Docker (fallback)

## PACC SSO for SVP candidates

Use this option only with a PACC integration authorized for your dashboard. It leaves dashboard account login unchanged.

1. Have PACC register the exact HTTPS callback URL `https://takamal-production.up.railway.app/auth/pacc_sso/callback`. The Qiwa init endpoint must already know that redirect URI.
2. Set `PACC_SSO_ORIGIN` on the server to the exact trusted HTTPS origin of the PACC authorization URL, without a path or trailing slash. The app derives the callback from Railway’s `RAILWAY_PUBLIC_DOMAIN`. Run `bun server/pacc-check.mjs` inside the deployed service to see it. For a custom domain, override `PACC_SSO_CALLBACK_URL` with the exact registered URL from step 1. Open the dashboard on the same origin as the callback. Restart the app. Leave `PACC_SSO_ORIGIN` unset to disable SSO. Admin-enabled t2hub takes precedence.
3. Open the SVP login panel and choose **Sign in with PACC SSO**. Allow the popup and finish sign-in there. Keep the dashboard open. New SSO candidates have no saved password and must sign in again when their session expires.

Confirm the following contract with the provider before deployment. The existing Qiwa API base and tenant are used. GET `/auth/pacc_sso/init` must return a JSON `authorize_url`, `url`, `redirect_url`, or `authorization_url` with a unique, unpredictable state and the exact registered redirect_uri. The observed SVP tenant returned a provider-owned staging callback and a PKCE challenge. Confirm that the provider handles the PKCE verifier on exchange. Do not rewrite the redirect URI. The browser must return with query parameters `code` and `state`. POST `/auth/pacc_sso/callback` receives those fields as JSON and must return an SVP access token accepted by GET `/individual_labor_space/profile` with a top-level email. Provider cookies, separate registration completion and additional client secrets are not implemented.

Use a single server instance or sticky sessions. Pending state is held in memory for five minutes, with one active sign-in per dashboard user. Exclude callback query strings from proxy logs. Test locally with `bun test server/tests/pacc-sso.test.ts` (mock provider).

Run `bun server/pacc-check.mjs` from the repository root on a network with Qiwa access. Verify the reported HTTPS authorization origin with PACC before trusting it. The command exits nonzero if the origin is unset or mismatched, the callback differs, state is missing, or initialization fails. A successful check only verifies initialization.

## Dashboard login with Auth0

Use Auth0 Universal Login for the existing dashboard account. Keep SVP/Qiwa authentication separate. In the US Auth0 tenant `dev-tl2nro4digl6fxpe`, configure application `kRsoKnR0Ezgk9bkjyYz2Ti2SUrYB2w23` as a Single Page Application with Authorization Code, PKCE, RS256, token endpoint authentication None and an enabled login connection. Add this exact Allowed Callback URL without removing any existing entries.

    https://takamal-production.up.railway.app/login

The server exchanges the code and checks the issuer, signature, audience, expiry and nonce. No Auth0 client secret is used. First login requires choosing Link Auth0 & Log In with the existing Takamal mobile number and password. Create the local account first if needed. Email is never used to infer ownership or privileges. Logout ends the dashboard session and the next Auth0 login requests fresh authentication.

The issuer, client ID and callback are public constants in server/src/auth0.ts. Pending requests expire after five minutes and need a single Railway replica or sticky routing. Persist SQLite on a volume. Test with bun test server/tests/auth0.test.ts.

Signed-in users can choose **Link Auth0** above **Log Out** in the dashboard sidebar. Confirm the current Takamal password and complete Auth0 in the same tab within five minutes. The dashboard keeps its original session and shows **Auth0 linked** on success. Linking cannot replace an existing link or transfer an Auth0 identity to another account. Qiwa SVP credentials are separate.
