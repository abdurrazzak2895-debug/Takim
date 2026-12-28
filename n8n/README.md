# Real Reservation — Pre-Payment Check

Import `real-reservation-pre-payment-check.json` into n8n and activate it.
Create the **Reservation Webhook Basic Auth** credential on the webhook node.
The workflow does not need a Qiwa credential: Takim reads Qiwa using the
credential attached to the selected candidate, then sends n8n only the
server-verified reservation/session snapshot.

Configure Takim's server environment:

```env
N8N_PRE_PAYMENT_CHECK_URL=https://n8n.example.com/webhook/real-reservation-pre-payment-check
N8N_PRE_PAYMENT_CHECK_USERNAME=your-webhook-user
N8N_PRE_PAYMENT_CHECK_PASSWORD=your-webhook-password
N8N_PRE_PAYMENT_CHECK_REQUIRED=true
```

With the URL unset and `N8N_PRE_PAYMENT_CHECK_REQUIRED` not set to `true`, the
existing payment flow is unchanged. Set the required flag to `true` to block
payment if the URL or credentials are missing or n8n cannot confirm the
snapshot. When a URL is configured, the check always runs before reusing or
creating a payment checkout. The URL must use HTTPS; HTTP is accepted only for
localhost development. Keep credentials in the server environment, never in
the URL or browser.

Before calling n8n, Takim uses the booking's selected Qiwa candidate to:

1. Read and confirm the exact real reservation.
2. Resolve its numeric Qiwa session ID and match any saved session mapping.
3. Fetch the numeric session live from Qiwa; verify its ID, center name,
   reservation date, and available seat count.
4. Update the shared session/seat data used by the admin session view, then
   send the verified snapshot to the webhook. Qiwa tokens and opaque session
   tokens are never sent to n8n.

n8n independently validates `eventType`, reservation ID, numeric and confirmed
session IDs, expected and confirmed center names, and a positive integer seat
count. It responds with `paymentAllowed` and `reasons`. Takim proceeds only
when the HTTP response is successful and `paymentAllowed` is exactly `true`;
all mismatches and workflow errors block checkout. This flow is limited to
Qiwa bookings and does not change the separate T2Hub payment route.

The local `preview.html` demonstrates the decision logic with mock values. It
does not contact Qiwa/n8n or create a reservation or payment.
