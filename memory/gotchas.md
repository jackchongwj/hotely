# Gotchas

- **Sandbox has no real outbound IPv6.** Supabase's "direct connection" host (`db.<ref>.supabase.co`) is IPv6-only — always use the **pooler** connection string (`aws-0-<region>.pooler.supabase.com`, username `postgres.<project-ref>`) instead, or the connection will fail with "Network is unreachable" despite DNS resolving fine.
- **Local systemd-resolved can cache stale NXDOMAIN.** After a paused host resumes, the local resolver can keep returning NXDOMAIN for a while after public DoH (`dns.google/resolve`) already showed valid records. `resolvectl flush-caches` fixed it. Use a public DoH query to sanity check before concluding a remote host is actually down.
- **`DATABASE_SCHEMA.md` in the repo root is stale** — an early design doc that doesn't match the real schema (invented tables, wrong enums, missing tables). Do not use it as a reference; read `server/db/schema.js` directly.

- **New tables are open to Supabase's public API until row-level security is on.** Use `npm run db:push --prefix server` (not bare `drizzle-kit push`); `server/test/rls.test.js` fails if any `public` table has it off. The server connects as `postgres`, which bypasses RLS, so enabling it never affects the app.
- Cookies are shared across `localhost` ports. To test as a second user in the browser, use `127.0.0.1` (start Vite with `--host`), not another localhost port.
- `npm test --prefix server` runs against the dev database. Tests clean up their own rows, but `seed.js` wipes everything except `hotel_settings`.
- Seed dates are relative to the day it runs. Reseed to bring "today" back in line.

- A test that picks "any other room" from the seeded data will modify real dev rows when the code under test is broken (a red run checked a guest into room 101). Tests create their own fixtures for anything they mutate.
- Hotel room statuses: Vacant | Occupied | Maintenance | Out Of Order. Check-in needs Vacant.

- drizzle wraps Postgres errors: the SQLSTATE (e.g. 23505) can be on `err.cause.code`, not `err.code`.
- Demo mode keeps data in memory, so a full page load resets it. Navigate client-side (history.pushState + popstate) when testing multi-page flows there.
- Webhook routes need the raw body (Stripe signs exact bytes): index.js keeps `req.rawBody` via express.json's `verify`.
- Uploads: check magic bytes, not the filename or the browser's content type; receipts are served via an authenticated route with `Cache-Control: private, no-store` (a CDN once cached private files).
- Pay Now never records money itself: the gateway webhook does. Only desk channels (cash, bank transfer, other, own-terminal card/wallet) are typed in by staff.

- Email wording lives in templates (server/emails/events.js has the defaults). A new placeholder must be added to that event's `tokens` AND provided by its `build()`; the demo mock in client/src/demo/routes.ts keeps its own copy of the token lists, so update both or its defaults fail validation.
- Template values are escaped by the engine; never put raw guest text into a `blocks` value. Blocks are trusted HTML built from esc()'d data only.
- Room totals (availability, occupancy, RevPAR) must use `inInventory` from server/utils/roomInventory.js, never a bare count of `rooms`: deleted and Out Of Order rooms are not sellable.
- Tests that assume untaxed totals must call `pinNoTaxes(db, s.hotelSettings)` in `before` and its returned restore in `after` (dev DB now has SST 8% and tourism tax RM10). Settings fields the form may write are listed in `EDITABLE` in hotelSettings.controller.js: add new columns there.
- Guest cards: never add a card-number or CVV column or accept one in the API; the controller rejects anything but exactly 4 digits. New `guest_cards` rows need `npm run db:push` on other databases.
- Test fixture cleanup order: delete `activity_logs` before `approval_requests` (activity_logs.approval_id references it) or the `before` hook fails with a foreign key error.
- Never compute a stay's price as `daysOfStay x roomDetails.price`. Use the stored nights: `stayRoomCharge` (SQL), `roomChargeFor`/`nightsFor` (service), `reservation.roomCharge` (client). Tests that insert reservations straight into the DB get their nights lazily the first time an invoice or deposit needs them; revenue SQL only sees nights that exist, so insert `reservation_nights` rows in the test.
- Revenue by day is `earnedByDay` (checked-in, not cancelled, stay_date <= today at the hotel). Dates for nights are UTC calendar dates of the stored arrival (booking dates are UTC midnight).
- `getBusinessDate()` replaces the server clock for "today" in anything the front desk sees (dashboard, arrivals, revenue). Use `hotelToday()` only to decide whether a date has ended (audit) or to seed the first value. Tests that move the business date must restore it in `after` and clear any `audit_runs` they closed.
- The test server sets NIGHT_AUDIT_AUTO=off (test/server.js) so a spawned server never closes dates behind a test's back; a dev server with it on runs the audit at start-up if a date is due.
- nodemon on port 5001 restarts whenever a file under server/ is created or removed, including temp scripts (`_m.mjs`): wait ~8s after creating one before calling the dev server.
- Fixture users that make requests get `activity_logs` rows: delete those (and null `audit_runs.run_by_id`) before deleting the user, and do it in `after` before the user is removed.
- Text colours: body/secondary text needs 4.5:1. On white use text-gray-600 for secondary text and text-gray-500 only for hints and icons; never text-gray-400 for words. In dark mode use dark:text-gray-400 on gray-800 and dark:text-gray-300 on gray-700. Every text-gray-* needs a dark: partner. White text on a solid badge or button needs bg-red-600, bg-green-700, bg-amber-700 or darker. Do not put opacity on text. The audit script is in /home/jack/Projects/.playwright-mcp/contrast-audit.js (outside the repo; run it with the demo server on port 5190).
- Server tests share one `hotel_settings.business_date` row: run night-audit/business-date files with `--test-concurrency=1` (what `npm test` does), never as several files in parallel. Creating or deleting ANY file under server/ restarts the user's nodemon, whose start-up sweep closes every due business date and can collide with a running audit test; wait about 8 seconds after touching files and rerun the file alone before calling it a real failure.
