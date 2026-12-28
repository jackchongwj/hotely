import { eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { reservations, roomDetails } from '../db/schema.js';
import { deliver } from './email.service.js';
import { composeEmail } from './emailTemplates.service.js';
import { EVENTS, renderEvent } from '../emails/events.js';

const db = getDb();

// What the guest receives about money: the pay link and its reminder, the receipt, a refund, and what became of the
// deposit on a cancellation. The wording lives in the email templates (emails/events.js holds the defaults, and
// Hotel Settings → Email Confirmations edits them). The render functions are pure, so tests need no mailbox; the
// send functions load what they need and hand the finished email to the mail transport.

export const renderReceipt = (ctx, template) => renderEvent(EVENTS.payment_receipt, ctx, template);
export const renderPayLink = ({ reminder = false, ...ctx }, template) => renderEvent(reminder ? EVENTS.pay_link_reminder : EVENTS.pay_link, ctx, template);
export const renderRefund = (ctx, template) => renderEvent(EVENTS.refund_notice, ctx, template);
export const renderCancellation = (ctx, template) => renderEvent(EVENTS.cancellation_notice, ctx, template);

/** Money a booking platform collected is not ours to receipt; a failed attempt or a refund is not a receipt either. */
export const shouldEmailReceipt = (guest, payment) =>
  Boolean(guest?.email) && payment.kind !== 'refund' && payment.method !== 'ota' && (payment.status ?? 'succeeded') === 'succeeded';

export const stayOf = async (reservationId) => {
  if (!reservationId) return null;
  const [row] = await db.select({ reservation: reservations, roomType: roomDetails.name })
    .from(reservations).leftJoin(roomDetails, eq(reservations.roomTypeId, roomDetails.id)).where(eq(reservations.id, reservationId));
  return row ? {
    reservationId: row.reservation.reservationId, roomType: row.roomType, arrivalDate: row.reservation.arrivalDate,
    departureDate: row.reservation.departureDate, daysOfStay: row.reservation.daysOfStay, numAdults: row.reservation.numAdults,
  } : null;
};

const compose = async (guest, key, ctx) => {
  const mail = await composeEmail(key, { guest, ...ctx });
  return mail && { to: guest.email, ...mail };
};

export const sendPaymentReceiptEmail = (guest, invoice, payment) => deliver('Payment receipt', async () => {
  if (!shouldEmailReceipt(guest, payment)) return null;
  return compose(guest, 'payment_receipt', { stay: await stayOf(invoice.reservationId), invoice, payment });
});

export const sendPaymentLinkEmail = (guest, invoice, link, url) => deliver('Pay link', async () => {
  if (!guest?.email) return null;
  return compose(guest, 'pay_link', { stay: await stayOf(invoice.reservationId), invoice, link, url });
});

export const sendPaymentLinkReminderEmail = (guest, invoice, link, url) => deliver('Pay link reminder', async () => {
  if (!guest?.email) return null;
  return compose(guest, 'pay_link_reminder', { stay: await stayOf(invoice.reservationId), invoice, link, url });
});

export const sendRefundEmail = (guest, invoice, refund) => deliver('Refund notice', async () => {
  if (!guest?.email || refund.method === 'ota') return null;
  return compose(guest, 'refund_notice', { stay: await stayOf(invoice.reservationId), invoice, refund });
});

/** Sent only when a deposit was involved: a cancellation with no money to explain is left to the booking platform or desk. */
export const sendCancellationEmail = (guest, reservation, deposit) => deliver('Cancellation notice', async () => {
  if (!guest?.email || !['refunded', 'forfeited', 'online-refund-needed'].includes(deposit?.action)) return null;
  return compose(guest, 'cancellation_notice', { stay: await stayOf(reservation.id), deposit });
});
