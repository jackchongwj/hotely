# Macro Plan: MongoDB → Supabase Postgres Migration

Full approved plan lives at `/home/jack/.claude/plans/bright-snacking-sun.md` (outside repo). This file is the in-repo mirror/summary kept current as work progresses.

## Why
Atlas cluster was suspended and stopped resolving in DNS, which is what surfaced the dependency risk. Cluster has since been resumed and confirmed live, but the decision is to move off it to Supabase regardless.

## Decisions locked in
- Keep Express; swap only the data layer. `client/` stays byte-identical.
- Keep custom JWT/bcrypt/cookie auth as-is — only the underlying tables move.
- Migrate existing Atlas data (not a fresh start).
- Query layer: Drizzle ORM.
- Port pre-existing bugs faithfully; fix only what blocks the migration itself. Everything else goes in "Follow-ups" in the plan file, not touched now.
- File uploads stay on local disk; only `guest_documents` metadata moves to Postgres.

## Vertical slices (see memory/progress.md for atomic checklist)
1. **Phase 1** — Supabase project + Drizzle schema (`server/db/schema.js`), replace `server/config/db.js`.
2. **Phase 2** — One-shot ETL from Atlas → Postgres (`server/scripts/migrate-from-mongo.js`), parent-before-child insert order, ObjectId→uuid remapping.
3. **Phase 3** — Rewrite controllers off Mongoose onto Drizzle, ascending difficulty (straightforward CRUD → populate/joins → the 5 analytics aggregates → the reservation `$switch` sort → the one transaction).
4. **Phase 4** — Port `server/seed.js` to Drizzle, add a safety guard (it's destructive and currently has none).

## Hard parts flagged by exploration (see plan file for full detail)
- `Invoice.payments[]` embedded array has its own `_id` + a `ref: 'User'` — becomes a real child table, not JSONB.
- Two circular FK pairs (`Room⟷Reservation`, `Room⟷Housekeeping`) — nullable back-pointers, populate in a second pass.
- `analytics.controller.js`'s shared `revenuePipeline` helper has a typo (`preserveNullAndEmpty` vs `...Arrays`) making its `$unwind` behave as INNER JOIN today — port faithfully as INNER JOIN to keep dashboard numbers identical; do not silently upgrade to LEFT JOIN.
- `reservation.controller.js` has the only transaction — becomes a Drizzle transaction + `SELECT ... FOR UPDATE`, net simpler than the current Mongo session + standalone-fallback code.
