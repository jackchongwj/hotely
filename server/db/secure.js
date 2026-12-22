// Enables row-level security on every table in `public`. Run after `drizzle-kit push`, which creates tables
// without it. With no policies this blocks Supabase's public API; the server connects as `postgres`, which
// bypasses RLS, so the app is unaffected.
import 'dotenv/config';
import postgres from 'postgres';

export async function secureTables(sql) {
  const open = await sql`select tablename from pg_tables where schemaname = 'public' and not rowsecurity order by 1`;
  for (const { tablename } of open) await sql.unsafe(`alter table public."${tablename.replaceAll('"', '""')}" enable row level security`);
  return open.map((r) => r.tablename);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const sql = postgres(process.env.DATABASE_URL, { prepare: false });
  try {
    const done = await secureTables(sql);
    console.log(done.length ? `Enabled row-level security on: ${done.join(', ')}` : 'Every table already has row-level security.');
  } finally {
    await sql.end();
  }
}
