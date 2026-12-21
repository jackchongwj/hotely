# Gotchas

- **Sandbox has no real outbound IPv6.** Supabase's "direct connection" host (`db.<ref>.supabase.co`) is IPv6-only — always use the **pooler** connection string (`aws-0-<region>.pooler.supabase.com`, username `postgres.<project-ref>`) instead, or the connection will fail with "Network is unreachable" despite DNS resolving fine.
- **Local systemd-resolved can cache stale NXDOMAIN.** After a paused host resumes, the local resolver can keep returning NXDOMAIN for a while after public DoH (`dns.google/resolve`) already showed valid records. `resolvectl flush-caches` fixed it. Use a public DoH query to sanity check before concluding a remote host is actually down.
- **`DATABASE_SCHEMA.md` in the repo root is stale** — an early design doc that doesn't match the real schema (invented tables, wrong enums, missing tables). Do not use it as a reference; read `server/db/schema.js` directly.
