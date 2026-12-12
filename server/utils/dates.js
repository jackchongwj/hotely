// Mongoose auto-cast ISO date strings from req.body into Date objects
// transparently. Drizzle/postgres.js does not — a raw string against a
// timestamp column throws ("value.toISOString is not a function"). Any
// date field taken directly from req.body must be passed through this
// before an insert/update.
export function toDate(v) {
  if (v == null || v instanceof Date) return v;
  return new Date(v);
}
