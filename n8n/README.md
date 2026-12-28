# Real Reservation — Pre-Payment Check

Import `real-reservation-pre-payment-check.json` into n8n, then create and
select these credentials on the corresponding nodes:

- **Reservation Webhook Basic Auth**: protects the incoming webhook.
- **Selected Qiwa Candidate Read Only**: HTTP Bearer Auth for the same selected
  Qiwa candidate/account that created the reservation.

The workflow accepts a `POST` with this JSON body:

```json
{
  "eventType": "real_reservation_created",
  "reservationId": "reservation-id",
  "centerName": "Expected Center Name"
}
```

The session selected in the app may have an opaque/bookable ID, so the caller
does not pass that value as a numeric ID. The workflow first reads the real
reservation from Qiwa using `reservationId`, extracts the assigned numeric
`exam_session_id`, then reads that numeric session. It allows payment only if
the session ID matches the reservation, the center name matches, and Qiwa
reports an integer `available_seats` greater than zero. If Qiwa does not
expose the numeric session on the reservation, the workflow blocks payment
instead of guessing. Invalid input returns HTTP 400; an unconfirmed
reservation/session returns HTTP 502; a center/ID mismatch or zero seats
returns HTTP 409. Execution data saving is disabled.

Call the webhook only after a real reservation succeeds and before presenting
or submitting payment. The reservation/payment caller must stop when the
workflow returns `paymentAllowed: false`; importing this workflow alone does
not intercept Qiwa's own payment page or change the Takim app. The webhook
uses Basic Auth and the Qiwa token is stored as an n8n credential, not in this
export. The selected candidate's Qiwa credential must be authorized to read
both its reservation and the assigned session. This workflow does not use
Takim's encrypted credential store or update Takim's local session database.
