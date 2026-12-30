import { and, asc, eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { cardHolds, reservations } from '../db/schema.js';
import { addPayment, PaymentError } from './payments.service.js';
import { guestInvoiceOf } from './folioWindows.service.js';

const db = getDb();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cents = (n) => Math.round(Number(n) * 100) / 100;
const clean = (value) => (typeof value === 'string' ? value.trim() : '');

const requireReservation = async (reservationId) => {
  if (!UUID.test(reservationId ?? '')) throw new PaymentError(404, 'Reservation not found');
  const [reservation] = await db.select().from(reservations).where(eq(reservations.id, reservationId));
  if (!reservation) throw new PaymentError(404, 'Reservation not found');
  return reservation;
};

/** Records a pre-authorisation made on the hotel's card terminal. Nothing is charged by this. */
export const placeHold = async (reservationId, body = {}, placedById = null) => {
  await requireReservation(reservationId);
  const amount = cents(body.amount);
  if (!(amount > 0)) throw new PaymentError(400, 'Hold amount must be greater than 0');
  const approvalCode = clean(body.approvalCode);
  if (!approvalCode) throw new PaymentError(400, 'Enter the approval code printed by the terminal.');
  const last4 = clean(body.cardLast4);
  if (last4 && !/^\d{4}$/.test(last4)) throw new PaymentError(400, 'Card last four digits must be exactly four digits.');

  const [hold] = await db.insert(cardHolds).values({
    reservationId, amount, approvalCode, cardLast4: last4 || null,
    cardBrand: clean(body.cardBrand) || null, walletType: clean(body.walletType) || null,
    note: clean(body.note), placedById,
  }).returning();
  return hold;
};

export const holdsFor = async (reservationId) => {
  if (!UUID.test(reservationId ?? '')) return [];
  return db.select().from(cardHolds).where(eq(cardHolds.reservationId, reservationId)).orderBy(asc(cardHolds.createdAt));
};

// A hold can only be settled once; the conditional update is what stops two desks doing it at the same time.
const settleHold = async (id, changes) => {
  if (!UUID.test(id ?? '')) throw new PaymentError(404, 'Hold not found');
  const [hold] = await db.update(cardHolds).set({ ...changes, resolvedAt: new Date() })
    .where(and(eq(cardHolds.id, id), eq(cardHolds.status, 'held'))).returning();
  if (hold) return hold;
  const [existing] = await db.select().from(cardHolds).where(eq(cardHolds.id, id));
  if (!existing) throw new PaymentError(404, 'Hold not found');
  throw new PaymentError(409, `This hold was already ${existing.status}.`);
};

export const releaseHold = (id, userId = null) => settleHold(id, { status: 'released', resolvedById: userId });

/** Charges all or part of a hold to the stay's invoice as a card (or wallet) payment. */
export const captureHold = async (id, amount, userId = null) => {
  if (!UUID.test(id ?? '')) throw new PaymentError(404, 'Hold not found');
  const [current] = await db.select().from(cardHolds).where(eq(cardHolds.id, id));
  if (!current) throw new PaymentError(404, 'Hold not found');
  if (current.status !== 'held') throw new PaymentError(409, `This hold was already ${current.status}.`);

  const wanted = amount === undefined || amount === null || amount === '' ? current.amount : cents(amount);
  if (!(wanted > 0)) throw new PaymentError(400, 'Capture amount must be greater than 0');
  if (wanted > current.amount) throw new PaymentError(400, `A capture cannot be more than the hold of ${current.amount.toFixed(2)}.`);

  const invoice = await guestInvoiceOf(current.reservationId);
  if (!invoice) throw new PaymentError(400, 'Open this stay\'s invoice first, then capture the hold onto it.');

  const hold = await settleHold(id, { status: 'captured', capturedAmount: wanted, resolvedById: userId });
  try {
    const { payment, invoice: updated } = await addPayment(invoice.id, {
      method: hold.walletType ? 'wallet' : 'card', amount: wanted, reference: 'Captured from card hold',
      approvalCode: hold.approvalCode, cardBrand: hold.cardBrand, cardLast4: hold.cardLast4, walletType: hold.walletType,
    }, { recordedById: userId });
    // The invoice may have trimmed the amount to what was still owed; the hold records what was really taken.
    const [final] = await db.update(cardHolds).set({ capturedAmount: payment.amount }).where(eq(cardHolds.id, id)).returning();
    return { hold: final, invoice: updated };
  } catch (error) {
    await db.update(cardHolds).set({ status: 'held', capturedAmount: 0, resolvedAt: null, resolvedById: null }).where(eq(cardHolds.id, id));
    throw error;
  }
};
