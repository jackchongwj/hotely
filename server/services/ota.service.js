import { and, desc, eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { guests, invoicePayments, invoices, reservations } from '../db/schema.js';
import { OTA_CHANNELS } from '../utils/paymentLabels.js';
import { addPayment, PaymentError } from './payments.service.js';

const db = getDb();

const clean = (value) => (typeof value === 'string' ? value.trim() : '');
const cents = (n) => Math.round(Number(n) * 100) / 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Marks money the platform collected from the guest. The platform owes it to the hotel until the payout arrives. */
export const recordOtaPrepaid = async (invoiceId, body = {}, { recordedById = null } = {}) => {
  const [row] = await db.select({ channel: reservations.bookingChannel }).from(invoices)
    .innerJoin(reservations, eq(invoices.reservationId, reservations.id)).where(eq(invoices.id, invoiceId));
  if (!row) throw new PaymentError(404, 'Invoice not found');
  if (!OTA_CHANNELS.includes(row.channel)) {
    throw new PaymentError(400, 'Only a booking made through Booking.com or Agoda can be marked as prepaid by the platform.');
  }
  const reference = clean(body.reference);
  if (!reference) throw new PaymentError(400, `Enter the ${row.channel} booking reference.`);
  const amount = cents(body.amount);
  if (!(amount > 0)) throw new PaymentError(400, 'Payment amount must be greater than 0');

  return addPayment(invoiceId, { method: 'ota', amount, reference, otaName: row.channel, payoutStatus: 'pending', isDeposit: false }, { recordedById });
};

/** Every platform prepayment, with what each platform still owes the hotel. */
export const listPayouts = async (status = 'all') => {
  const rows = await db.select({
    paymentId: invoicePayments.id, invoiceId: invoices.id, invoiceNumber: invoices.invoiceNumber,
    reservationCode: reservations.reservationId, firstName: guests.firstName, lastName: guests.lastName,
    otaName: invoicePayments.otaName, reference: invoicePayments.reference, amount: invoicePayments.amount, paidAt: invoicePayments.paidAt,
    payoutStatus: invoicePayments.payoutStatus, payoutReference: invoicePayments.payoutReference, payoutReceivedAt: invoicePayments.payoutReceivedAt,
  }).from(invoicePayments)
    .innerJoin(invoices, eq(invoicePayments.invoiceId, invoices.id))
    .leftJoin(reservations, eq(invoices.reservationId, reservations.id))
    .leftJoin(guests, eq(invoices.guestId, guests.id))
    .where(and(eq(invoicePayments.method, 'ota'), eq(invoicePayments.kind, 'payment')))
    .orderBy(desc(invoicePayments.paidAt));

  const totals = {};
  for (const name of OTA_CHANNELS) totals[name] = { pending: 0, received: 0 };
  for (const row of rows) {
    const bucket = (totals[row.otaName] ??= { pending: 0, received: 0 });
    bucket[row.payoutStatus === 'received' ? 'received' : 'pending'] = cents(bucket[row.payoutStatus === 'received' ? 'received' : 'pending'] + row.amount);
  }
  const payouts = rows
    .filter((row) => status === 'all' || row.payoutStatus === status)
    .map(({ firstName, lastName, ...rest }) => ({ ...rest, guestName: `${firstName ?? ''} ${lastName ?? ''}`.trim() }));
  return { payouts, totals };
};

export const markPayoutReceived = async (invoiceId, paymentId, { reference } = {}) => {
  if (!UUID.test(invoiceId ?? '') || !UUID.test(paymentId ?? '')) throw new PaymentError(404, 'Payment not found');
  const [payment] = await db.select().from(invoicePayments).where(and(eq(invoicePayments.id, paymentId), eq(invoicePayments.invoiceId, invoiceId)));
  if (!payment) throw new PaymentError(404, 'Payment not found');
  if (payment.method !== 'ota') throw new PaymentError(400, 'Only a payment collected by Booking.com or Agoda has a payout.');
  if (payment.payoutStatus === 'received') throw new PaymentError(409, 'This payout was already marked as received.');
  await db.update(invoicePayments).set({ payoutStatus: 'received', payoutReceivedAt: new Date(), payoutReference: clean(reference) || null }).where(eq(invoicePayments.id, paymentId));
};
