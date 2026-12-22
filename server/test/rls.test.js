// Supabase exposes every table in `public` through its public API. Row-level security with no policies
// closes that door; the server connects as `postgres`, which ignores it. `npm run db:push` enables it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { default: postgres } = await import('postgres');
await import('dotenv/config');

const sql = postgres(process.env.DATABASE_URL, { prepare: false });
after(() => sql.end());

test('every table in the public schema has row-level security enabled', async () => {
  const open = await sql`select tablename from pg_tables where schemaname = 'public' and not rowsecurity order by 1`;
  assert.deepEqual(open.map((r) => r.tablename), [], 'run `npm run db:secure` in server/');
});
