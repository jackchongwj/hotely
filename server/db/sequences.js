import { sql } from 'drizzle-orm';
import { getDb } from './client.js';

const db = getDb();

// Replaces the hand-rolled Mongo `Counter` collection (previously
// duplicated across 4 call sites with slightly different semantics).
// Prefix + zero-padding is applied here, same as it was at the old call sites.
async function nextval(sequenceName) {
  const [{ nextval: value }] = await db.execute(sql.raw(`SELECT nextval('${sequenceName}') AS nextval`));
  return Number(value);
}

export async function nextCustomerId() {
  const n = await nextval('customer_id_seq');
  return `C${String(n).padStart(4, '0')}`;
}

export async function nextReservationId() {
  const n = await nextval('reservation_id_seq');
  return `R${String(n).padStart(4, '0')}`;
}

export async function nextInvoiceNumber() {
  const n = await nextval('invoice_id_seq');
  return `INV-${String(n).padStart(4, '0')}`;
}
