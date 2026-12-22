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
