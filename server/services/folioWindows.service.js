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

/** Does this window carry the stay's room block (room nights, packages, SST, tourism tax)? Null means the guest's. */
export const roomBlockIn = (reservation, window) =>
  window.billTo === 'guest' ? !reservation.roomWindowId || reservation.roomWindowId === window.id : reservation.roomWindowId === window.id;

/** Does this window carry this folio extra? Null means the guest's. */
export const chargeIn = (folio, window) =>
  window.billTo === 'guest' ? !folio.windowId || folio.windowId === window.id : folio.windowId === window.id;

/** The window an invoice belongs to; a legacy invoice with none belongs to the guest's. */
export const windowOfInvoice = async (invoice, q = db) => {
  if (invoice.windowId) {
    const [window] = await q.select().from(folioWindows).where(eq(folioWindows.id, invoice.windowId));
    if (window) return window;
  }
  return guestWindow(invoice.reservationId, q);
};

/** The invoice of a window, if it has one yet. */
export const invoiceOfWindow = async (window, q = db) => {
  if (window.billTo === 'guest') return guestInvoiceOf(window.reservationId, q);
  const [invoice] = await q.select().from(invoices).where(eq(invoices.windowId, window.id));
  return invoice ?? null;
};

/** True when the invoice is a company's, not the guest's. */
export const isCompanyInvoice = async (invoiceId, q = db) => {
  const [row] = await q.select({ billTo: folioWindows.billTo }).from(invoices)
    .innerJoin(folioWindows, eq(invoices.windowId, folioWindows.id)).where(eq(invoices.id, invoiceId));
  return row?.billTo === 'company';
};
