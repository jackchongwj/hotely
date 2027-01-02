# Plan: page audit, action log, admin approvals, richer seed data

Decisions (owner, 2026-12-22): staff changes in three categories are HELD until an administrator approves;
admins apply immediately. Categories: money (payments, folio charges), deleting records, reservation changes
(cancel, edit, extend, no-show). Seed data: extend `server/seed.js` and reseed the dev Supabase DB.

## Slices
1. Action log: one middleware records every POST/PUT/PATCH/DELETE (+ exports, invoice PDF, login/logout) in
   `activity_logs` with method, path, status, ip. `logActivity(req, ...)` only adds a richer description.
2. Approvals: `approval_requests` table, `approvable(key, label, handler)` wrapper on the routes above,
   `/api/approvals` list/approve/reject. Approving replays the stored handler as the requester.
3. Client: pending-approval toast (HTTP 202), Approvals page, Activity Log shows method/status/held flag.
4. Page wording fixes found in the audit (titles, Days vs Nights, Arrival vs Check-in, currency symbol).
5. Seed: dates relative to today, every status/scenario represented.

## Payments (BUILT 2026-12-24 to 2026-12-29, see progress.md; the text below is the original proposal)
Owner's brief: front-desk card and wallet payments; pay-by-link emailed to the guest, via Stripe and a local gateway; deposit at booking.
Design: `payments` become channel-aware. A channel is `cash | card_terminal | wallet | bank_transfer | duitnow_qr | link`.
1. Slice A  Payment ledger: extend invoice_payments (channel, status, provider, provider_ref, card brand/last4, approval code); add refunds and deposits; settings for enabled channels. Staff "Take payment" dialog per channel.
2. Slice B  Card holds (pre-auth / incidental): record, release, capture against a stay; shows on invoice and blocks nothing.
3. Slice C  Provider adapter (`createLink`, `verifyWebhook`, `refund`) + Stripe Checkout adapter, signed webhook marks invoice paid (idempotent).
4. Slice D  Emailed pay link: public pay page by unguessable token, expiry, resend, link status on invoice.
5. Slice E  Deposits at booking (percent or fixed from hotel settings), refund rules on cancellation.
6. Slice F  Second (local) gateway adapter.
Open: local gateway provider; what "card/wallet at the desk" means without a terminal vendor; deposit policy; currency (UI hard-codes `$`, settings has currency fields).

## Gap analysis vs Oracle Opera (noted 2026-12-29; from general knowledge of Opera plus our code, see audit.md)
Missing, in priority order: (1) rate plans / seasons / restrictions / packages; (2) night audit + business date + nightly room posting;
(3) cashiering depth: split folios, routing, transfers, city ledger/AR, cashier shift close, GL export; (4) profiles/CRM: companies,
travel agents, loyalty, preferences, merge; (5) groups/blocks/allotments; (6) two-way channel manager (rates+availability out; today bookings in only,
generic JSON unverified against real Booking.com/Agoda); (7) connecting rooms, waitlist, auto room assignment, housekeeping credits;
(8) integrations: POS, key cards, PBX, terminals, online/mobile check-in; (9) forecast/pickup/flash reports, revenue management; (10) multi-property, granular roles, GDPR purge, fiscal rules (MY tourism tax, LHDN e-invoice: confirm current rules first).
Out of scope for this project size: POS, sales and catering, multi-property, revenue management.

## Future: key-card (door lock) integration (noted 2026-12-29, not scheduled)
Hotely never talks to locks. The lock vendor (ASSA ABLOY Visionline, Salto, Dormakaba, Onity) runs a key server + desk encoder; Hotely asks it to cut keys.
- Adapter per vendor behind one interface `issueKey({room, extraDoors, validFrom, validTo, count}) / cancelKey / readCard`, same pattern as server/payments/.
- `key_issues` log table (reservation, room, validity, issued_by, count, status) + activity log; permission to issue; duplicate keys optional approval.
- UI: Make key / Duplicate key at check-in and on the reservation; failure never blocks check-in (manual fallback).
- Settings: vendor, key-server address; credentials env-only.
- Hard part: encoder/key server sit on the hotel LAN, a cloud server cannot reach them, so a small local agent (or vendor cloud gateway) is needed. Vendor API docs and test kit usually need a commercial agreement, so the real adapter stays untested until then.
- Buildable now: interface, log, UI, settings, and a simulated vendor (success / fail / timeout) to test flows. Mobile keys (BLE/NFC SDK) are a separate native-app project.

## Plan: Rates, Night Audit, Company accounts (drafted 2026-12-29, awaiting owner answers on the open points)
Build order: Phase 0 foundation, then Rates, then Night Audit, then Company accounts. Rates come first because the audit posts per-night rates.
Verify each slice with tests first (watch red), full server suite, tsc, lint, both vite builds. Keep to about five files per slice.

### Phase 0: per-night rate snapshot (prerequisite, also fixes audit finding F2): DONE 2026-12-29, see progress.md
Owner decisions applied: revenue per night (earned = checked in and night has come), invoices not re-synced when a stay is extended after the invoice exists (left for Night Audit), room type change reprices all nights.
Today a reservation has no price: revenue and invoice use daysOfStay x the room type's CURRENT price, so repricing rewrites history.
**Schema:** `reservation_nights` (id, reservation_id FK cascade, stay_date `date`, rate numeric(10,2), rate_plan_id uuid null, created_at), unique (reservation_id, stay_date), index on stay_date. One row per night slept (arrival date .. departure date - 1).
**Write paths** (one helper `syncNights(tx, reservation)` in `server/utils/stayNights.js`, called inside the same transaction):
- book (`reservation.controller` ~192) and channel import (`channels.service` ~99): write every night at the room type's current price.
- edit dates (~283) and extend (~341): keep rows still inside the stay, price only NEW nights at the current price, delete nights at/after a shortened departure.
- edit room type: re-snapshot all nights at the new type's current price (a different product, so a fresh price is right).
- cancel / no-show: keep the rows (history); revenue queries already filter by status.
**Read paths to switch** (sum `reservation_nights.rate` instead of `daysOfStay x roomDetails.price`):
`invoice.controller` ensureInvoice (room line becomes nights x per-night rates; if rates differ across nights, one line per distinct rate), `deposits.service` roomCharge, `analytics.controller` revenueExpr (+ ADR/RevPAR), `dashboard.controller` (2 places), `reservation.controller` billing summary (~98), `export.controller`, plus a `roomCharge` field on reservation payloads so the client's `reservationTotal`, `FolioModal` and guest history stop recomputing. BookingForm's live total stays a quote at the current price.
**Backfill:** idempotent script (also run by seed): every reservation without nights gets rows at today's room-type price (owner decision 2026-12-29). Dev DB via raw SQL, `npm run db:push` elsewhere.
**Slices** (tests first, about five files each):
- P0.1 table + `stayNights.js` pure functions (`nightDates`, `diffNights`) with unit tests incl. 1-night, month end, DST-free UTC dates, shorten, extend.
- P0.2 write paths wired in book/edit/extend/room-type change/channel import; API tests assert rows and rates after each action.
- P0.3 backfill + seed; test that backfill is idempotent and skips reservations that have nights.
- P0.4 read paths and client `roomCharge` (server tests: reprice a room type, existing reservation's invoice, revenue, deposit unchanged, new booking uses new price). Demo mocks mirror it.
- P0.5 README, progress, gotchas; full suite, tsc, lint, both builds, demo walk-through.
**Done when:** changing a room type price does not change an existing reservation's invoice, deposit or revenue (test); extending a stay prices only the new nights; all suites green.
**Risks:** (1) arrival_date is a timestamptz, so the date a night belongs to must be derived the same way everywhere (confirm the stored convention in P0.1 before anything else); (2) an invoice is created once and not re-synced when a stay is extended later (existing behaviour, left alone unless you say otherwise); (3) every revenue query changes source, so analytics tests need a before/after comparison on the seeded data; (4) channel imports that arrive without a price use the current rack rate.

### Item 1: Rate plans, seasons, restrictions, packages: DONE 2026-12-29 (see progress.md)
Schema: `rate_plans` (code, name, kind public|corporate|package|member, active, is_default, company_id nullable);
`rates` (rate_plan_id, room_type_id, valid_from, valid_to, dow_mask, price, extra_adult, min_los, max_los, closed, closed_to_arrival, closed_to_departure);
`packages` (code, name, price, posting per_night|per_stay|per_person, taxable) and `rate_plan_packages`. `room_details.price` stays as the rack-rate fallback.
Slices:
- R1 Pricing engine `quote(roomType, ratePlan, arrival, departure, adults, children)` returns per-night rates + restriction violations (pure, unit tested; most specific/latest rate wins on overlap).
- R2 Schema + CRUD API + default "BAR" plan per room type from existing prices (migration + seed).
- R3 Booking uses a plan: reservations.rate_plan_id, nights written from the quote, restrictions enforced in bookRoom/extend/edit and in the public/channel import paths (reject or flag needs_review).
- R4 Packages: components posted per night/stay as folio lines (breakfast etc.), shown on the invoice.
- R5 UI: Rates page (grid by room type x date range, seasons, restrictions, stop-sell), booking form plan picker with live quote, reservation shows plan.
- R6 Demo mocks, README, seed (seasons, a corporate plan, a breakfast package).
Risks: overlapping ranges, day-of-week masks, extend/edit re-quoting, channel imports that name no plan (use default).

### Item 2: Night audit, business date, nightly posting
**BUILT SCOPE (decided 2026-12-30, deviates from the text below):** room charges are NOT copied into folio rows. Revenue and invoices are already derived from the stored nights (Phase 0), so a second posted copy could only double count. The audit instead: (1) keeps a BUSINESS DATE in hotel_settings (`getBusinessDate`, replaces the server clock for dashboard, analytics, arrivals, revenue); (2) lists pre-checks (arrivals not checked in, in-house stays past their departure, rooms Occupied with no stay); (3) admin-chosen no-shows on a manual run; (4) stores a day snapshot per date in `audit_runs` (occupancy, ADR, RevPAR, room revenue, arrivals, departures, payments by method); (5) refreshes open invoices of in-house stays so extensions and late folio charges reach them (the Rates-era decision 2 'no re-sync until Night Audit'); (6) advances the date. Auto run at 03:00 hotel time (`NIGHT_AUDIT_TIME`, `NIGHT_AUDIT_AUTO=off` disables; tests disable it) catches up missed dates one by one and never marks no-shows; manual run is admin-only and only for a date that has ended. Also: reservations.package_lines jsonb snapshots the plan's packages at booking.
Schema: `hotel_settings.business_date` (date); `audit_runs` (business_date unique, status running|done|failed, run_by, run_at, summary jsonb); folio rows get `kind` (room|tax|package|extra), `stay_date`, unique (reservation_id, kind, stay_date) so posting is idempotent.
Audit steps, in one transaction under an advisory lock: (1) pre-checks listed to the user: arrivals not checked in, departures not checked out, rooms Occupied with no stay; (2) mark chosen no-shows (through the approvals flow for staff, direct for admin); (3) post tonight's room charge, package lines and tax for every in-house stay from reservation_nights; (4) store the day's snapshot (occupancy, ADR, RevPAR, room revenue, payments by method, arrivals/departures); (5) advance business_date. Refuse to run twice for a date or to skip a date.
Slices:
- N1 Business date + `getBusinessDate()` used instead of `new Date()` in dashboard/analytics/arrivals (fixes UTC "today" finding F4). Tests with a fake clock.
- N2 Posting service (idempotent, per-stay, tested incl. mid-stay extend, room move, late check-out).
- N3 Audit run: pre-checks, no-show handling, snapshot, roll; admin-only endpoint `POST /api/night-audit` + `GET /api/night-audit/preview`.
- N4 Reports read posted revenue and snapshots (daily revenue = posted lines for the business date, not "departed today x price").
- N5 UI: Night Audit page (checklist, preview totals, Run), audit history; optional cron off by default.
- N6 Backfill/seed, demo mocks, README.
Risks: invoice currently builds the room line from nights x price at creation, so it must switch to posted nights without double counting; tax must be posted once; time zone (`HOTEL_TIMEZONE`).

### Item 3: Company accounts, city ledger, split folios: DONE 2027-01-02 (C1-C6, see progress.md; the slice text below is the original plan plus the owner decisions taken on the way)
Schema: `companies` (name, type company|travel_agent, reg no, billing contact/email/address, terms_days, credit_limit, rate_plan_id, commission_pct, active); `reservations.company_id`;
`invoices` unique(reservation_id) becomes one invoice per window: `folio_windows` (reservation_id, window_no, label, bill_to guest|company) and `folios.window_id`, `invoice_payments` stay on their invoice;
`routing_rules` (company_id or reservation_id, category, to_window); `ar_entries` (company_id, invoice_id, amount, due_date, status open|partial|paid) + payment method `city_ledger`.
Slices:
- C1 Companies CRUD + link on booking; duplicate check; UI under Guests or Finance. DONE 2026-12-31 (UI under Finance > Companies; create/edit/delete admin only, staff can read and pick; duplicates refused by name or reg no, not just warned).
- C2 Folio windows: charges assigned to a window, split and transfer a line between windows (and between rooms of one company), invoice per window; migration keeps today's single window.
  OWNER DECISIONS 2026-12-31 for C2: (1) a real `folio_windows` table, every invoice hangs off a window (NOT "window 1 = the existing invoice row"); (2) check-out is blocked only by a GUEST window with a balance, an open company window never blocks it; (3) a master folio IS in scope: one company window can collect charges from several reservations (rooms) of one company.
  DESIGN: `folio_windows` (id, reservation_id nullable = master window, bill_to guest|company, company_id, label). A guest window per stay (partial unique on reservation_id where bill_to='guest'), created lazily with the invoice. `invoices.window_id` (unique, set null on delete) and `invoices.reservation_id` stays as the stay the invoice is about; its unique constraint is dropped; it becomes nullable only for master windows (C2c). Charge sources routed to a window: (a) a stay's room block = room nights + packages + SST + tourism tax, via `reservations.room_window_id` (null = its guest window), (b) each folio extra via `folios.window_id` (null = guest window). A window's invoice = the union of what is routed to it; taxes are worked out per stay's room block (nationality is per guest) and summed, 'other tax rate' applies to the window subtotal. Legacy invoices with window_id null count as the guest window (no backfill is needed to keep working).
  C2b DECISION 2026-12-31: moving or splitting charges, moving the room block and removing a window need administrator approval for other staff (approvable keys folio.move, folio.split, folio.room.move, folio.window.delete).
  C2c DECISIONS 2026-12-31: (1) a company can have SEVERAL named master folios open at once (unique name per company, case-insensitive), each with its own invoice and balance; (2) only stays booked to that company (reservations.company_id = the master's company) can be routed to its master folios. DESIGN: a master window is a folio_window with reservation_id null, bill_to company, company_id and label (the name); `invoices.reservation_id` becomes nullable (master invoices have none, nor a guest). Routing reuses reservations.room_window_id and folios.window_id, now allowed to point at a master window of the stay's company. A master invoice = for each routed stay, that stay's `invoiceFigures` for the master window, lines prefixed with the reservation code and guest, taxes summed per stay (nationality is per guest; tourism_tax_rate shows the highest rate). Every reroute re-syncs the stay's windows AND every master window it touched (before and after); folio delete refreshes the master the charge was on; the night audit refreshes master invoices too. A company-window invoice (stay or master) is billed to the company: PDF 'Bill to' is the company, the email goes to the company's billing email (400 when it has none), never the guest; online payment links are not offered for company invoices (companies pay by transfer). Deleting a master window: refused once it has payments; otherwise stays go back to the guest and their invoices are refreshed.
  C2 STEPS: C2a table + invoice window link + one helper (`guestInvoiceOf`) for every 'the invoice of this stay' lookup (check-out, deposits, holds) + the new check-out rule, behaviour otherwise unchanged; C2b routing: window API (list, create company window), move or split a folio extra, move a stay's room block, invoiceFigures per window, refresh all windows; C2c master folio: a company window without a home stay, charges from several stays, invoice/PDF/email/pay page without a single reservation; C2d UI: window tabs in the invoice/folio modal, move and split dialogs, Billing list shows windows; C2e demo, docs. Risks: tests delete invoices then reservations (windows must cascade with the reservation), PDF/email/pay-page/receipts assume one stay per invoice, night audit refresh must cover every window, AR must never double count.
- C3 Routing rules applied when a charge is posted (room+tax to company window, extras to guest).
  C3 DECISIONS 2027-01-02: (1) one standing rule per company (its default; no per-stay override in C3); (2) a rule routes the room block (with its taxes) and, per folio category (Room Service, Minibar, Laundry, Parking, Phone, Spa, Other), company or guest; (3) the credit limit only warns, and a company that is switched off stops routing (new charges fall back to the guest); (4) a rule applies to NEW charges and at booking/check-in only; changing a rule never rewrites existing bills, staff move old charges by hand (with approval).
- C4 City ledger: settle a window to a company (creates ar_entry, ledger entry `city_ledger`, not cash), company payments allocated to open invoices, credit limit warning (soft) or block (owner choice).
  C4 DECISIONS 2027-01-02: (1) no ledger table: what a company owes is the sum of balances on its open company-window and master-folio invoices (the invoices ARE the ledger); (2) 'Transfer to company' on a guest's invoice, for a stay booked to that company only, routes the whole stay (room and every charge) to the company window; refused once the guest has paid anything on it (move charges by hand instead); administrator approval for other staff; (3) a company pays with ONE bank transfer that is auto-allocated to its oldest open invoices first (excess refused); (4) company invoices fall due departure + the company's payment terms; the company list and account view show owed, overdue and credit-limit use (warn only). Aging buckets and statements are C5.
- C5 AR aging report (current/30/60/90), company statement PDF + email via the template system.
- C6 UI, demo, seed, README. Money changes go through approvable().
Risks: `invoices.reservation_id` unique constraint, getOrCreateInvoice, invoice PDF/email, receipts and refunds assume one invoice per reservation; totals are rebuilt from the ledger so AR must not double count.

### Owner decisions (2026-12-29)
1. Night audit is AUTOMATIC (cron at the roll time, plus a manual Run for admins as a fallback). Roll time CONFIRMED: 03:00 hotel time (`HOTEL_TIMEZONE`).
2. SST as its own tax line, "follow what the market does" (owner delegated). Market picture from web search (travel/vendor blogs, NOT official RMCD/LHDN text, so re-check before go-live): service tax 8% on accommodation (since 1 Mar 2024); tourism tax RM10 per ROOM per night for foreign guests only (Malaysians and PRs exempt), reported separately; state levies exist locally (e.g. Melaka/Penang heritage fees, Selangor sustainability fee). UNSETTLED in sources: whether SST applies to a hotel service charge. Plan: SST = configurable rate (default 8%) on room + package lines, own line on the invoice; tourism tax = separate configurable per-room-night amount applied when the guest's nationality is not Malaysian; service charge not modelled yet. E-invoice rule noted: a single transaction over RM10,000 needs its own e-invoice; phase-in dates conflict between sources, so confirm hotel's revenue band with the owner/accountant.
   DONE 2026-12-29: Hotel Settings → Billing → Tax Registration holds `tax_id` (TIN) and `e_invoice_classification` (default line classification code), validated (A-Za-z0-9-, max 20 / A-Za-z0-9 max 10). DONE 2026-12-29: SST (`sst_rate`, on the room charge only) and tourism tax (`tourism_tax_per_night`, per room per night, skipped when nationality is Malaysia/Malaysian) are separate lines on new invoices (invoices.sst_rate/sst_amount/tourism_tax_rate/tourism_tax_amount; utils/invoiceTaxes.js). The older `tax_rate` still applies to the whole subtotal ("Other tax rate"). Invoices are snapshots: a rate change affects only new invoices; folio extras added after creation are still not re-priced (known, addressed by Night Audit). Per the owner NO tax registration numbers are configured: SST registration number, tourism tax registration number, per-line tax type, printing the TIN on invoices/PDF and MyInvois submission are NOT built.
3. Rates v1 INCLUDES packages.
4. Credit limit: WARN only, never block.
5. Backfill nightly rates for existing reservations from today's prices.
