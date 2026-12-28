# Codebase audit vs a full PMS (2026-12-29)
Method: read schema.js, routes, reservation/invoice/dashboard/analytics controllers, auth and index.js. Not exercised against a live browser run this time.
Severity: H = wrong numbers or data risk, M = missing capability that hurts daily use, L = polish.

## Findings that are bugs or risks in what exists
- F1 (H) FIXED 2026-12-29 (utils/roomInventory.js `inInventory`; test/roomCounts.test.js; Out Of Order and deleted rooms are not inventory, Maintenance still is). Was: room counts ignore soft-deleted and out-of-service rooms. `checkAvailability`, dashboard occupancy and analytics (occupancy, RevPAR denominator) use `count(*) from rooms` with no `is_deleted` filter and no Maintenance/Out Of Order exclusion. A deleted or broken room still counts as sellable, so the hotel can be overbooked and occupancy% is understated.
- F2 (H) No price on a reservation. Revenue (dashboard daily/weekly, analytics) and the invoice room line are `daysOfStay x roomDetails.price` using the CURRENT price. Repricing a room type rewrites past revenue and unpaid invoices. Fix: Phase 0 in plan.md.
- F3 (H) Revenue is recognised on the day of check-out for the whole stay (dashboard `getDailyRevenue`: checked in AND out, departure today), excludes folio extras and tax, and ignores the payment ledger. It is not per-night, so a 5-night stay appears in one day. Fixed by Night Audit N4.
- F4 (M) "Today" is computed with `new Date()` / `toISOString()` (UTC or server time) in dashboard queries, while the hotel runs in Asia/Kuala_Lumpur. Between 00:00 and 08:00 local the arrivals/departures/revenue are for the wrong day. Fixed by the business date (N1).
- F5 (M) Availability is by room TYPE count only. A booking may name a room, but unassigned bookings are not checked against specific rooms, connecting rooms, or rooms blocked for maintenance dates. Room assignment happens at check-in and can fail late.
- F6 (M) `reservations.reservation_id` (R0001) and `guests.email` are not unique and there is no guest merge. Duplicate profiles accumulate (there is a duplicate check endpoint on create only).
- F7 (M) One invoice per reservation (unique `invoices.reservation_id`): no split billing, no company payer, no folio transfer between rooms. Blocks Item 3.
- F8 (M) Only two roles (User, Administrator). Approvals cover money/delete/reservation changes, but there are no per-feature permissions (e.g. housekeeping staff can reach any `requireAuth` route).
- F9 (L) Channel import accepts a generic JSON contract; real Booking.com/Agoda payloads and rate/availability push are unverified (known gap).
- F11 (M) FIXED 2026-12-29 (EDITABLE allow-list + rate validation in hotelSettings.controller.js; test/hotelSettings.test.js). Was: `updateHotelSettings` writes `req.body` straight into `hotel_settings` (mass assignment, admin only): any column can be set and the email sender checks in updateEmailSender are bypassed. Fix with an allow-list of fields + per-field validation (tax details already validated).
- F10 (L) Gateway-side refunds are manual; a failed reminder email is not retried; the demo has no payment ledger history (known gaps).

## Capability gaps vs Opera (see plan.md for the ranked list)
Rates/packages, night audit, split folios/city ledger/AR, companies/travel agents/loyalty, groups/blocks, two-way channel manager, connecting rooms/waitlist/auto-assign, POS/key card/PBX integrations, forecast/pickup/flash reports, multi-property, GDPR purge, fiscal rules.

## What is solid (checked)
- Booking is serialised per room type by an advisory lock inside a transaction; check-in claims the room with a conditional update in a transaction.
- Auth: httpOnly + sameSite strict cookies, helmet, CORS allow-list, trust proxy configured, login lockout fields, rate limiters, requireAdminAuth on settings and money configuration.
- Every state-changing request is written to the activity log; held staff changes go through approvals; payment ledger is idempotent per provider reference; webhooks verified on the raw body.
- Test suite: 259 tests across API, payments, approvals, channels, chat, audit, RLS, emails.

## Recommended order
1) Fix F1 now (small, safe, with tests). 2) Phase 0 snapshot. 3) Rates. 4) Night audit (also resolves F3, F4). 5) Company accounts (resolves F7). Then F6 guest merge and F8 permissions.
