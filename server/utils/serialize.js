// Mongoose returned `_id` everywhere (including inside populated sub-objects),
// and every client/src/services/api.ts interface is written against that
// contract. Postgres/Drizzle rows use `id`. Rather than alias every single
// query, every controller response is passed through this before res.json()
// so the wire format stays byte-identical to what the client already expects.
export function toClient(value) {
  if (Array.isArray(value)) return value.map(toClient);
  if (value instanceof Date) return value;
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k === 'id' ? '_id' : k] = toClient(v);
    }
    return out;
  }
  return value;
}
