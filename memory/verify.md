# Definition of Done — MongoDB → Supabase Migration

1. **Schema parity** — `drizzle-kit push` succeeds; 22 tables exist (19 ports + `invoice_payments`, `guest_documents`, `invoice_line_items`), with all FKs, unique constraints, and indexes from the Mongoose models present (esp. `Reservation`'s compound availability index).
2. **Data parity** — every table's row count matches the Mongo census taken before ETL. Spot-check: pull one reservation joined to its guest, room type, invoice, and invoice payments — shape and values match what Mongo returned for the same record.
3. **Boot** — `cd server && npm run dev` connects with no crash; `GET /health` reports connected.
4. **Full stack** — `npm run dev` from repo root brings up both client and server via `concurrently`; Vite proxy to `:5001` for `/api`, `/auth`, `/socket.io` still works.
5. **Manual UI pass** (log in as `admin@hotely.com`) — dashboard KPIs, reservation list ordering (CASE-based sort matches old `$switch`), create a booking (exercises transaction + sequence), check-in/check-out, invoice + payment (exercises `invoice_payments` join), analytics revenue charts (must numerically match pre-migration — INNER JOIN behavior preserved on purpose), guest search (`ILIKE`), CSV export, housekeeping, socket chat + live notifications.
6. **Zero client diff** — `git status` shows no changes under `client/` for the whole migration.
7. **No regressions beyond the 7 logged follow-up bugs** — anything new introduced by the migration itself must be fixed before calling a phase done; the 7 pre-existing bugs in the plan's "Follow-ups" section are explicitly out of scope and should not block sign-off.

Rollback path if verification fails: revert changes under `server/`, point `MONGO_URL` back as the active connection — Atlas stays live and untouched until this passes.
