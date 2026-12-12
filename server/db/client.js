import 'dotenv/config';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from './schema.js';

let queryClient;
let db;

// Lazily created so this module can be imported before dotenv.config() has
// run in index.js — same guard style as config/db.js's `connectDB()`.
export function getDb() {
  if (!db) {
    queryClient = postgres(process.env.DATABASE_URL, { prepare: false });
    db = drizzle(queryClient, { schema });
  }
  return db;
}

export async function closeDb() {
  if (queryClient) await queryClient.end();
}
