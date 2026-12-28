# Progress

## Audit findings (2026-12-22, dev DB)
- Data consistent: day counts, invoice maths, payment sums, room/reservation links, flag combinations.
- Stale seed: dates are fixed in May/June, so 3 "checked in" stays are months overdue, 4 confirmed bookings never
  arrived, 6 housekeeping tasks overdue. Room 202 is Occupied with no reservation.
- Logging gap: only 5 call sites log; activity_logs has 1 row.
- Wording: /rooms/maintenance tab title is just "Hotel Admin"; Reservation List says "Days", others "Nights";
  billing says Check-in/Check-out, reservations say Arrival/Departure; availability prices show `$` but invoices use RM.

## Slices
- [x] 1 action log  - [x] 2 approvals (server)  - [x] 3 client  - [x] 4 wording  - [x] 5 seed

## Check-in / check-out rules (2026-12-24)
- [x] Check-in refuses cancelled, already-in or checked-out stays, missing/unknown room, wrong room type, non-Vacant room; room is claimed with a conditional update inside a transaction.
- [x] Check-out refuses guests not checked in or already out; unpaid invoice balance returns 409 `UNPAID_BALANCE` unless `allowUnpaid: true` is sent. Client: `lib/checkOut.ts` asks the desk, used by the three check-out screens.
- Not browser-verified against the real server (server tests only; demo API has no unpaid-balance case).

## Payments (built 2026-12-24) - see plan.md "Payments"
- [x] Currency follows hotel settings (lib/money.ts + CurrencyContext); dev DB and seed set to MYR/RM.
- [x] Ledger: channels cash|card|wallet|bank_transfer|online|other, card/wallet slip details, refunds, totals rebuilt from ledger (services/payments.service.js).
- [x] Gateways: payments/{billplz,stripe,sandbox}.js behind payments/index.js; signed webhooks (/api/webhooks/*), idempotent via unique (provider, provider_ref, kind).
- [x] Pay links + public pay page (/pay/:token), emailed; card holds (place/release/capture); deposits (% of room charge, cut-off refund on cancel).
- [x] UI: InvoiceModal panels, Hotel Settings deposit card + Online Payments status, demo-mode mocks.
- Tests: server/test/payments.test.js (46), payment-providers.test.js (13). Real Billplz/Stripe not exercised: no accounts; adapters tested against a fake gateway and signed fake webhooks.
- [x] (2026-12-28) Fixed-amount deposits, Pay Now (gateway checkout + QR, auto-recorded), payment receipts (upload/replace/remove).
- [x] (2026-12-28) Process Payment page; OTA prepaid ledger + payout tracking; Booking.com/Agoda settings + inbound booking import (server/channels, services/channels.service.js, test/channels.test.js). Not connected: no partner access, so only the normalised JSON endpoint exists.
- [x] (2026-12-28) Payment emails (server/services/paymentEmails.js: receipt, pay link, refund, cancellation+deposit; pure render fns tested in test/paymentEmails.test.js). email.service.js now logs failed sends, escapes names, adds a plain-text part. Sender hotely@jackchong.me via Resend, DNS verified in Cloudflare.
- [x] (2026-12-28) Pay link expiry reminder: payment_links.reminded_at (raw ALTER on dev DB; `npm run db:push` elsewhere), sendDueReminders in paymentLinks.service.js, hourly cron in index.js, test/payLinkReminders.test.js. Mail to example.com/.test addresses is skipped in send().
- [x] (2026-12-28) Hotel Settings → Email Confirmations is now a live card (GET /api/settings/email, POST /api/settings/email/test, admin only; never returns keys). Tests: test/emailSettings.test.js (ports 5109-5111).
- Open: Stripe/Billplz-side refunds are manual (ledger flags onlineRefundNeeded); Billplz paid_amount vs link amount mismatch is recorded as paid, not flagged; no admin UI to edit approvals for holds yet.
- [x] (2026-12-28) Reseeded with a new data set (server/seed.js): 32 guests, 76 stays over ±6 weeks, full payment ledger (deposits, refunds, receipts, failed card, OTA prepaid with pending/received payouts), pay links, card holds, channel_bookings incl. errors. hotel_settings tax stays as the user set it (0): channels tests assume it. Demo fixtures recaptured; demo date shift now anchored to `capturedOn`.
- [x] (2026-12-28) Business Email (replaces the live status card): sender name + address in hotel_settings (email_sender_name/address; FROM_EMAIL fallback), DB-backed email_templates (builtin edited/disabled rows, custom rows), template engine (server/emails/{engine,events,layout,format,hotel}.js), services/emailTemplates.service.js, controllers/emailSettings.controller.js. All 9 emails render from templates (defaults in emails/events.js); staff send custom ones via POST /api/reservation-list/:id/send-email. Client: EmailConfirmations.tsx + EmailTemplateEditor.tsx (live preview) + booking/EmailGuest.tsx. Removed "Recent bookings from platforms" from ChannelConnections. Tests: emailTemplates (20), emailTemplatesApi (15, port 5112). Other DBs need `npm run db:push` (email_templates, hotel_settings sender columns, payment_links.reminded_at).
