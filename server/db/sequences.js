import { sql } from 'drizzle-orm';
import { getDb } from './client.js';

const db = getDb();

// Human-readable IDs: a Postgres sequence value with a prefix and zero-padding.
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

export async function nextTicketNumber() {
  const n = await nextval('maintenance_ticket_id_seq');
  return `MT-${String(n).padStart(4, '0')}`;
}
