# Progress: MongoDB → Supabase Migration

## Pre-work (done)
- [x] Diagnosed Atlas outage (DNS NXDOMAIN → confirmed resumed via public DoH)
- [x] Explored full Mongoose model graph, query call sites, aggregates, auth/realtime/infra (3 parallel Explore agents)
- [x] Decisions confirmed with user (architecture, auth, data, ORM, bug scope, file storage)
- [x] Plan approved: `/home/jack/.claude/plans/bright-snacking-sun.md`
- [x] Supabase project created (`frdnneneqtqdrhvsqwkd`, ap-southeast-1)
- [x] Resolved IPv6-only direct-connection blocker → using pooler URI
- [x] `DATABASE_URL` set in `server/.env`, connectivity verified (`psql` → Postgres 17.6)
- [x] Whitelisted this machine's IP (`219.92.211.144`) on Atlas for the eventual ETL read

## Phase 1 — Schema (done)
- [x] Add `drizzle-orm`, `drizzle-kit`, `postgres` to `server/package.json`
- [x] `server/db/schema.js` — all 19 models + 3 child tables (`invoice_payments`, `guest_documents`, `invoice_line_items`) = 21 tables total
- [x] 3 Postgres sequences replacing `Counter` (customer_id_seq@10, reservation_id_seq@15, invoice_id_seq@1)
- [x] `server/db/client.js` — new Drizzle client (`getDb()`/`closeDb()`), added **alongside** existing Mongoose `config/db.js`, not replacing it yet. Decision: Mongo and Postgres must coexist through Phase 3 since controllers are migrated one at a time and the app must stay runnable throughout. `config/db.js`/`index.js` Mongo-specific bits (health check, graceful shutdown, mongoose import) get retired at the **end** of Phase 3, not now.
- [x] `drizzle-kit push` to Supabase, verified 21 tables, all FKs (incl. both circular pairs), all indexes, correct sequence start values
- Note: Supabase's own `auth.refresh_tokens_id_seq` / `realtime.subscription_id_seq` also show up in `pg_sequences` — those are platform-managed, not ours (different schemas).

## Phase 2 — ETL (done)
- [x] `server/scripts/migrate-from-mongo.js` — reads raw Mongo collections directly (not via Mongoose models, so it's decoupled from Phase 3's model deletion), truncates + resets sequences each run so it's safely re-runnable
- [x] Row-count parity verified exactly against Mongo census (room_details 4, users 2, guests 10, rooms 15, housekeeping 8, reservations 15, inventory 12, messages 1, notifications 2, activity_logs 1, hotel_settings 1; everything else 0)
- [x] Spot-checked joined reservation→guest→roomtype→room shapes — correct
- [x] Circular FK back-pointers (rooms.current_reservation_id ⟷ reservations.room_id) verified consistent on all 3 occupied rooms
- [x] Sequences primed at 10 / 15 / 1, matching pre-migration Mongo `Counter` values exactly
- Current live data has 0 invoices/folios/maintenance_tickets/refresh_tokens/announcements/shifts — those code paths are written and will need testing during Phase 3 with data created through the app itself, since the existing dataset can't exercise them.

## Phase 3 — Controllers (in progress, batched ~5 files at a time)

**Cross-cutting infra built this phase (applies to every remaining controller):**
- `server/utils/serialize.js` — `toClient()` recursively renames every `id` key to `_id` (incl. nested populated/joined objects), since the client's `api.ts` interfaces are written against Mongoose's `_id` contract and Postgres/Drizzle rows use `id`. Every controller response must go through this before `res.json()`.
- **Gotcha found & fixed**: destructuring a Drizzle table object (`const { password, ...rest } = users`) to exclude a column leaks Drizzle internals (`enableRLS`, 11 symbols) into the selection — breaks `.select()`. Always list wanted columns explicitly instead.
- Confirmed Drizzle's `.set({...})` silently skips `undefined`-valued keys (doesn't null them out) — same partial-update behavior as the old `findByIdAndUpdate`, so the direct destructuring-based partial-update pattern ports over unchanged.
- `doublePrecision` columns return as plain JS `number` via postgres.js (not strings) — no parseFloat needed anywhere.

**Batch 3a — done, verified against live Supabase data:**
- [x] `user.controller.js`
- [x] `roomdetail.controller.js`
- [x] `notification.controller.js`
- [x] `hotelSettings.controller.js`
- [x] `inventory.controller.js`
- [x] `services/notification.service.js` (not a controller, but `inventory.controller.js`'s low-stock alert depends on it — converted alongside; fan-out to all users + socket emit verified working)

**Batch 3b — done, verified against live Supabase data:**
- [x] `folio.controller.js`, `shift.controller.js`, `announcement.controller.js`, `activityLog.controller.js`, `calendar.controller.js`
- Join pattern established: `leftJoin` + explicit column selection with aliased names (e.g. `authorFname`), then a small `withX(row)` mapper nests them into the `{_id, fname, lname, role}` shape the client expects. Repeated per-file rather than a shared abstraction since projections differ each time.
- **New pre-existing bug found (not caused by migration, ported faithfully per decision)**: `announcement.controller.js`'s `createAnnouncement` reads `req.user._id`, but `requireAuth` only ever sets `req.user = {id, email, role}` — same bug class as the documented "activityLog gets null userId" follow-up, but worse here: `authorId` is a required field, so **announcement creation is likely already completely broken in production** (every attempt throws a required-field/NOT NULL error → 400). Ported as-is (will 400 identically under Postgres); flagged to user; added to follow-ups list.
- `folio.controller.js` has the same `req.user?._id` pattern but non-fatal (nullable column) — separate, milder instance of the same bug class.

**Batch 3c — done, verified against live Supabase data:**
- [x] `room.controller.js`, `housekeeping.controller.js`, `guest.controller.js`, `maintenance.controller.js`, `export.controller.js`
- [x] `helpers/error.handler.js` converted (dependency of maintenance.controller.js) — also dropped its dead `mongoose` import while touching it; kept the `path`/`user` fields dropped (consistent with the Phase 1 schema decision not to add them — those were already silently discarded by Mongoose `strict` mode too)
- [x] `db/sequences.js` created — shared `nextCustomerId()`/`nextReservationId()`/`nextInvoiceNumber()`, replacing 4 duplicated Mongo Counter call sites
- **New nested-select pattern discovered**: Drizzle's `.select({ a: t1.col, nested: { b: t2.col } })` produces genuinely nested result objects, and automatically collapses an all-null left-joined nested object to `null` — this maps directly onto Mongoose's `.populate()` semantics (including 2-level-deep nesting, verified). Used throughout instead of manual join-then-reshape.
- **Real bug found & fixed (migration-caused, not pre-existing)**: Drizzle/postgres.js requires actual `Date` objects for `timestamp` columns — a raw ISO string from `req.body` passed straight to `.values()`/`.set()` throws `"value.toISOString is not a function"`. Mongoose used to auto-cast these silently. Added `server/utils/dates.js`'s `toDate()` and applied it at every date field sourced directly from request bodies (guest.dateOfBirth, shift.date, housekeeping.dueDate/completedDate so far — **watch for this same issue in reservation/invoice controllers next**).
- Deliberately excluded `password` from `assignedTo`/`reportedBy` full-user joins in housekeeping/maintenance — the original Mongoose `.populate()` calls had no field restriction there and would have leaked bcrypt hashes to the client. Not a "port faithfully" violation since the client never reads that field; flagged to user as a closed pre-existing vulnerability.
- Two-alias pattern for joining the same table twice (maintenance's reportedBy/assignedTo, both -> users) via `alias()` from `drizzle-orm/pg-core`.
- `deleteRoom`/`deleteGuest` are soft-deletes (set `isDeleted`), matching original — test cleanup must hard-delete separately, this tripped up testing once (leftover row blocked a unique constraint on retry).
**Batch 3d — done, verified against live Supabase data:**
- [x] `reservation.controller.js` — sort-priority query, full booking lifecycle (create/flags/extend/edit/scan/check-in/check-out/cancel/no-show), all tested end to end
- [x] `services/activityLog.service.js`, `services/email.service.js` (its `getHotel()` only) converted — cross-cutting deps of this controller
- **Real bug #1 (migration-caused) found & fixed**: raw `sql\`...${jsDate}...\`` template interpolation does NOT get Drizzle's column-type Date serialization — postgres.js's low-level binding throws `ERR_INVALID_ARG_TYPE` on a bare `Date`. Fix: always pass `.toISOString()` when interpolating a date into a raw `sql` template (this is different from passing a Date to `.values()`/`.set()` against a real column, which works fine via `toDate()`).
- **Real bug #2 (migration-caused, more serious) found & fixed**: the ETL's `truncateAndResetSequences()` had an off-by-one — Mongo's `Counter.seq` stores the LAST value already consumed (e.g. `seq:15` means R0015 already exists), but the code did `RESTART WITH 15`, which replays that same value on the next `nextval()`. This silently duplicated `R0015` (reservationId has no unique constraint, ported to match Mongo exactly) rather than erroring. `customer_id_seq` had the identical bug but got masked by luck (an earlier failed test insert had already burned the one colliding value, and `customerId` *does* have a unique constraint so a real collision there would have thrown). Fixed to `RESTART WITH 11`/`16` (one past each Counter value); re-ran the ETL to purge the corrupted duplicate and restore a clean baseline.
- Transaction pattern: `db.transaction(async (tx) => {...})` + `SELECT pg_advisory_xact_lock(hashtext(roomTypeId))` inside the transaction to serialize concurrent bookings for the same room type — replaces Mongo's session/withTransaction + its standalone-fallback branch (not needed on Postgres), net code reduction as the plan predicted.
- Confirmed `reservation.leadTime`/`totalPrice` (computed in the original `buildReservationData` but never in the Mongoose schema) were always silently stripped by Mongoose `strict` mode and never persisted — dropped from the Postgres insert entirely rather than added, since that's the actual pre-existing behavior.
- Simplification: populated `customerId`/`guest` objects in reservation responses omit the `documents` child-table array (client's `Guest.documents` is optional and unused in these contexts) — avoids a subquery-per-row for a field nothing reads here.
**Batch 3e — done, verified against live Supabase data:**
- [x] `invoice.controller.js` — 3-level nested populate (invoice→reservation→{customer,roomType} + invoice→guest directly), both child tables (line items ordered by `position`, payments joined to recordedBy user and ordered by `paidAt`), full lifecycle tested: create (with a real folio-charge line item), idempotent re-fetch, partial payment, overpayment clamped to balance, send (PDF+email), PDF byte generation (valid `%PDF` header), void-when-paid correctly rejected.
- Needed a second `alias()` of `guests` (`reservationGuest`) since the query joins guests twice — once via `reservation.customerId`, once via `invoice.guestId` directly — same pattern as maintenance's dual-`users` join.
- `onDelete: 'cascade'` on both child tables confirmed working (deleting an invoice cleans up its line items/payments automatically, verified zero orphans).
**Batch 3f — done, verified against live Supabase data:**
- [x] `analytics.controller.js` (6 endpoints incl. 5 aggregates via shared `revenueExpr`), `dashboard.controller.js` (6 endpoints incl. 2 aggregates)
- Faithfully preserved the INNER-JOIN-via-typo bug (`preserveNullAndEmpty` instead of `...Arrays`) using `.innerJoin()` instead of `.leftJoin()` throughout analytics — confirmed revenue figures depend on this.
- **Real bug #3 (migration-caused) found & fixed, most subtle so far**: grouping by a computed SQL expression (`to_char(arrival_date AT TIME ZONE tz, 'YYYY-MM-DD')`) failed with `column "arrival_date" must appear in GROUP BY` even though the SELECT/GROUP BY/ORDER BY all contained textually-identical expressions. Root cause: `sql\`...${tz}...\`` used in 3 places bound `tz` to 3 *separate* parameters ($1/$3/$4) — Postgres's GROUP BY validity check requires syntactic identity at parse time and can't assume 3 different placeholders will bind to the same value, even if they will. Fix: since `TZ` is server config (not user input), inline it via `sql.raw()` as a literal instead of a bound param, making all 3 usages textually identical. Worth remembering for any future grouped-by-computed-expression query.
**Batch 3g + final Phase 3 cleanup — done:**
- [x] `auth.controller.js`, `services/auth.service.js`, `middleware/auth.middleware.js` (only its live `User.findOne` query — `findAndValidateUser` bug deliberately NOT fixed, confirmed still reproduces: `requireAuth` with a valid access token still falls through to the refresh-token path), `socket.js` (handshake auth + chat + notification history, all off Mongoose now)
- [x] **Real bug caught mid-rewrite**: `auth.service.js`'s `generateTokens`/`validateAndRefreshToken` originally mixed `.id`/`._id` inconsistently across the rewrite — fixed to consistently use `.id` (internal-only shape, no client contract to preserve here). Also caught a dropped `eq(refreshTokens.token, refreshToken)` filter I'd accidentally left out of `validateTokens`'s refresh-token query — fixed before it shipped.
- [x] `config/db.js` rewritten to Postgres as the sole DB connection (Mongo fully retired — this was deferred from Phase 1 specifically so Mongo and Postgres could coexist during the controller-by-controller migration; now safe since every controller/service/middleware/socket.js is off Mongoose except `seed.js`, which Phase 4 will convert)
- [x] `index.js` — health check now reports Postgres connection state, graceful shutdown closes the Drizzle client, midnight cron sweep uses Drizzle, `express-mongo-sanitize` dropped (uninstalled from package.json too)
- **Real bug #4 (migration-caused) found & fixed, most impactful**: `index.js` calls `dotenv.config()` in its own body, but ES module imports are hoisted and execute first — and since ~15 controller/service files call `getDb()` at their own module top level, that ran *during import resolution*, before `dotenv.config()` had populated `process.env`. `DATABASE_URL` was `undefined` when the connection pool was constructed, and postgres.js silently fell back to OS-user auth (`password authentication failed for user "jack"`). Fixed by having `db/client.js` self-load `dotenv/config` as its first import, since every DB-touching module imports through it — guarantees env vars are loaded regardless of what imports it or when.
- [x] **Full HTTP boot test**: `npm run dev` actually started, `/health` reports connected, and a real `curl` session (login → dashboard → reservation list → analytics KPIs → room rack → token validate) all passed against the live running server, cookies and all.

## Phase 4 — Seed (not started)
- [ ] Port `server/seed.js` to Drizzle + `TRUNCATE ... RESTART IDENTITY CASCADE`
- [ ] Add destructive-run guard (NODE_ENV / connection check)

## Verification (done)
- [x] Schema parity, data parity, boot check, full-stack dev run — all passed throughout each phase
- [x] `git status` shows zero diff under `client/` — confirmed
- [x] `server/models/*.js` deleted (only `seed.js` referenced it, which is now converted); confirmed zero remaining Mongoose imports anywhere except `scripts/migrate-from-mongo.js` (intentionally kept — it's the ETL's read path from Atlas)
- [x] Real browser pass (full `npm run dev` from repo root, both client+server): logged in as admin, and walked Dashboard → Reservation List (visually confirmed the sort-priority ordering: checked-in first, then confirmed-upcoming, then checked-out/cancelled) → Billing (created a real invoice via `getOrCreateInvoice`, recorded a payment via `recordPayment`, watched status flip Draft→Paid with a live socket.io toast notification) → Housekeeping board → Guest Management (all 10 guests) → Activity Log (confirmed the known null-userId bug reproduces faithfully, client shows "System" as a graceful fallback). Zero console errors on reload. Test invoice cleaned up afterward — DB confirmed back to pristine ETL state.
- Atlas cluster still live and untouched (not deleted) — kept as the rollback path per the plan, though the app no longer touches it (`MONGO_URL` remains in `.env` for reference/rollback only).

## Summary: 4 real bugs found and fixed during the migration (all migration-caused, not pre-existing)
1. Raw `sql\`...${date}...\`` interpolation of a JS `Date` — postgres.js's low-level binding requires strings/Buffers, not bare Dates.
2. ETL sequence off-by-one — `RESTART WITH n` replays value `n` rather than starting after it; silently duplicated `R0015` since `reservationId` has no unique constraint.
3. Grouping by a computed SQL expression referencing the same bound parameter 3 times — Postgres's GROUP BY validity check requires syntactic identity, and 3 separate placeholders for one value don't qualify even though they'll bind equally.
4. `dotenv.config()` called in `index.js`'s body loses the race against hoisted ES module imports — ~15 files call `getDb()` at their own module top level, which ran before env vars were loaded, silently defaulting to OS-user Postgres auth.

Also confirmed several **pre-existing** bugs (not migration-caused, ported faithfully per the "port faithfully" decision, all logged for the user separately): `findAndValidateUser` undefined (auth middleware always falls through to refresh-path), `announcement.controller.js`'s `req.user._id` (likely breaks announcement creation entirely), `folio.controller.js`'s milder same-pattern bug, activityLog's null userId.
