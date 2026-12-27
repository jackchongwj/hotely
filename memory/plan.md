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

## Payments (proposed 2026-12-24, awaiting answers on open points)
Owner's brief: front-desk card and wallet payments; pay-by-link emailed to the guest, via Stripe and a local gateway; deposit at booking.
Design: `payments` become channel-aware. A channel is `cash | card_terminal | wallet | bank_transfer | duitnow_qr | link`.
1. Slice A  Payment ledger: extend invoice_payments (channel, status, provider, provider_ref, card brand/last4, approval code); add refunds and deposits; settings for enabled channels. Staff "Take payment" dialog per channel.
2. Slice B  Card holds (pre-auth / incidental): record, release, capture against a stay; shows on invoice and blocks nothing.
3. Slice C  Provider adapter (`createLink`, `verifyWebhook`, `refund`) + Stripe Checkout adapter, signed webhook marks invoice paid (idempotent).
4. Slice D  Emailed pay link: public pay page by unguessable token, expiry, resend, link status on invoice.
5. Slice E  Deposits at booking (percent or fixed from hotel settings), refund rules on cancellation.
6. Slice F  Second (local) gateway adapter.
Open: local gateway provider; what "card/wallet at the desk" means without a terminal vendor; deposit policy; currency (UI hard-codes `$`, settings has currency fields).
