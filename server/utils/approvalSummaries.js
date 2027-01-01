import { eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { companies, folios, folioWindows, guests, invoices, reservations } from '../db/schema.js';

const db = getDb();

const reservationText = async (id) => {
  const [r] = await db.select({ code: reservations.reservationId, first: guests.firstName, last: guests.lastName })
    .from(reservations).leftJoin(guests, eq(reservations.customerId, guests.id)).where(eq(reservations.id, id));
  return r ? `${r.code} (${r.first} ${r.last})` : null;
};

export const describeReservation = (verb) => async (req) => {
  const text = await reservationText(req.params.id);
  const to = req.body?.departureDate ? ` to ${req.body.departureDate}` : '';
  return text && `${verb} reservation ${text}${to}`;
};

export const describeGuest = (verb) => async (req) => {
  const [g] = await db.select().from(guests).where(eq(guests.id, req.params.id));
  return g && `${verb} ${g.firstName} ${g.lastName} (${g.customerId})`;
};

export const describeRefund = async (req) => {
  const [inv] = await db.select().from(invoices).where(eq(invoices.id, req.params.id));
  const { amount, reason } = req.body ?? {};
  return inv && `Refund ${amount} on invoice ${inv.invoiceNumber}${reason ? ` (${reason})` : ''}`;
};

export const describeHoldCapture = async (req) => {
  const { amount } = req.body ?? {};
  return `Capture ${amount ?? 'the full amount'} of a card hold onto the invoice`;
};

export const describePayment = async (req) => {
  const [inv] = await db.select().from(invoices).where(eq(invoices.id, req.params.id));
  const { method, amount } = req.body ?? {};
  return inv && `Record ${method} payment of ${amount} on invoice ${inv.invoiceNumber}`;
};

const windowName = async (id) => {
  if (!id) return 'the guest';
  const [w] = await db.select().from(folioWindows).where(eq(folioWindows.id, id));
  return w ? (w.billTo === 'guest' ? 'the guest' : w.label || 'a company') : 'another window';
};

export const describeMoveCharge = async (req) => {
  const [charge] = await db.select().from(folios).where(eq(folios.id, req.params.id));
  return charge && `Move the charge "${charge.description}" (${charge.amount.toFixed(2)}) to ${await windowName(req.body?.windowId)}`;
};

export const describeSplitCharge = async (req) => {
  const [charge] = await db.select().from(folios).where(eq(folios.id, req.params.id));
  return charge && `Split ${req.body?.amount} off the charge "${charge.description}" (${charge.amount.toFixed(2)}) to ${await windowName(req.body?.windowId)}`;
};

export const describeRoomWindow = async (req) => `Bill the room charges of a stay to ${await windowName(req.body?.windowId)}`;

export const describeRemoveWindow = async (req) => `Remove ${await windowName(req.params.id)}'s billing window and send its charges back to the guest`;

export const describeTransfer = async (req) => {
  const [stay] = await db.select({ code: reservations.reservationId, company: companies.name }).from(reservations)
    .leftJoin(companies, eq(reservations.companyId, companies.id)).where(eq(reservations.id, req.params.id));
  return stay && `Transfer everything on the guest's bill for ${stay.code} to ${stay.company ?? 'its company'}`;
};

export const describeCompanyPayment = async (req) => {
  const [company] = await db.select({ name: companies.name }).from(companies).where(eq(companies.id, req.params.id));
  return company && `Record a payment of ${Number(req.body?.amount).toFixed(2)} from ${company.name}, spread over its oldest open invoices`;
};
