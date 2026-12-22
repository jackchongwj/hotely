# Gotchas

- **Sandbox has no real outbound IPv6.** Supabase's "direct connection" host (`db.<ref>.supabase.co`) is IPv6-only — always use the **pooler** connection string (`aws-0-<region>.pooler.supabase.com`, username `postgres.<project-ref>`) instead, or the connection will fail with "Network is unreachable" despite DNS resolving fine.
- **Local systemd-resolved can cache stale NXDOMAIN.** After a paused host resumes, the local resolver can keep returning NXDOMAIN for a while after public DoH (`dns.google/resolve`) already showed valid records. `resolvectl flush-caches` fixed it. Use a public DoH query to sanity check before concluding a remote host is actually down.
- **`DATABASE_SCHEMA.md` in the repo root is stale** — an early design doc that doesn't match the real schema (invented tables, wrong enums, missing tables). Do not use it as a reference; read `server/db/schema.js` directly.

- **New tables are open to Supabase's public API until row-level security is on.** Use `npm run db:push --prefix server` (not bare `drizzle-kit push`); `server/test/rls.test.js` fails if any `public` table has it off. The server connects as `postgres`, which bypasses RLS, so enabling it never affects the app.
- Cookies are shared across `localhost` ports. To test as a second user in the browser, use `127.0.0.1` (start Vite with `--host`), not another localhost port.
- `npm test --prefix server` runs against the dev database. Tests clean up their own rows, but `seed.js` wipes everything except `hotel_settings`.
- Seed dates are relative to the day it runs. Reseed to bring "today" back in line.
