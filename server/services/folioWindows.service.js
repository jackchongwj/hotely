import { and, eq, isNull, or } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { folioWindows, invoices } from '../db/schema.js';

const db = getDb();

/** The stay's own window, made the first time it is needed. Safe to call twice at once. */
export const guestWindow = async (reservationId, q = db) => {
  await q.insert(folioWindows).values({ reservationId, billTo: 'guest', label: 'Guest' }).onConflictDoNothing();
  const [window] = await q.select().from(folioWindows).where(and(eq(folioWindows.reservationId, reservationId), eq(folioWindows.billTo, 'guest')));
  return window;
};

/**
 * "The invoice of this stay": the one in the guest's window. An invoice made before windows existed has none
 * and counts as the guest's. Company windows are never returned, so what the company owes cannot be mistaken for
 * what the guest owes.
 */
export const guestInvoiceOf = async (reservationId, q = db) => {
  const [row] = await q.select({ invoice: invoices }).from(invoices)
    .leftJoin(folioWindows, eq(invoices.windowId, folioWindows.id))
    .where(and(eq(invoices.reservationId, reservationId), or(isNull(folioWindows.id), eq(folioWindows.billTo, 'guest'))));
  return row?.invoice ?? null;
};
