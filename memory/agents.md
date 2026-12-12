# Agents & Tech Stack

## Stack
- Client: Vite + React + TypeScript, Tailwind, react-router-dom, socket.io-client. Fully decoupled from DB — 51 functions in `client/src/services/api.ts` all go through one `request()` helper hitting `/api/*` and `/auth/*`. **Must stay untouched during the Supabase migration.**
- Server: Node ESM, Express 4, socket.io 4, JWT (jsonwebtoken) + bcrypt auth, cookie-based sessions, multer (disk uploads), node-cron, Resend/nodemailer for email, pdfkit for invoices.
- DB (migrating): MongoDB Atlas (Mongoose 6) → Supabase Postgres (Drizzle ORM).
- No test suite, no TypeScript on the server, no existing migrations tooling.

## Supabase project
- Project ref: `frdnneneqtqdrhvsqwkd` (new project, created 2026-09).
- Region: ap-southeast-1.
- Connection: **must use the pooler**, not the direct-connection host — this sandbox has no real outbound IPv6 route, and Supabase's direct host (`db.<ref>.supabase.co`) is IPv6-only. Pooler host `aws-0-ap-southeast-1.pooler.supabase.com:6543` resolves to IPv4 and works.
- `DATABASE_URL` is set in `server/.env` (pooler URI). `MONGO_URL` is kept alongside it for rollback until migration is verified.

## Notable gotchas already hit
- Local DNS resolver (`127.0.0.53`) cached a stale NXDOMAIN for the old Atlas cluster host after it resumed from being paused — `resolvectl flush-caches` fixed it. If a Supabase/Atlas host mysteriously won't resolve after a known-good change, check the local cache before assuming the remote side is broken.
