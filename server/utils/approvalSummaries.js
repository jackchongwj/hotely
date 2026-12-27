import { eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { guests, invoices, reservations } from '../db/schema.js';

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
