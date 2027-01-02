import { eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { folioWindows, hotelSettings, invoicePayments, reservations, roomDetails } from '../db/schema.js';
import { addRefund, PaymentError } from './payments.service.js';
import { roomChargeFor } from './stayRates.service.js';
import { guestInvoiceOf } from './folioWindows.service.js';

const db = getDb();

const DAY = 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cents = (n) => Math.round(Number(n) * 100) / 100;

const load = async (reservationId) => {
  if (!UUID.test(reservationId ?? '')) throw new PaymentError(404, 'Reservation not found');
  const [reservation] = await db.select().from(reservations).where(eq(reservations.id, reservationId));
  if (!reservation) throw new PaymentError(404, 'Reservation not found');
  const [roomType] = reservation.roomTypeId ? await db.select().from(roomDetails).where(eq(roomDetails.id, reservation.roomTypeId)) : [null];
  const [settings] = await db.select().from(hotelSettings).limit(1);
  const invoice = await guestInvoiceOf(reservationId);
  const ledger = invoice ? await db.select().from(invoicePayments).where(eq(invoicePayments.invoiceId, invoice.id)) : [];
  return { reservation, roomType, settings, invoice, ledger };
};

// Deposit payments still held: what was paid as a deposit, less any of it already refunded.
const depositRows = (ledger) => {
  const deposits = ledger.filter((p) => p.kind === 'payment' && p.status === 'succeeded' && p.isDeposit);
  return deposits.map((p) => {
    const refunded = ledger.filter((r) => r.kind === 'refund' && r.refundOfId === p.id).reduce((sum, r) => sum + r.amount, 0);
    return { payment: p, remaining: cents(p.amount - refunded) };
  });
};

/** How much deposit the hotel asks for on this booking, how much has come in, and how much is still due. */
export const depositSummary = async (reservationId) => {
  const { reservation, settings, invoice, ledger } = await load(reservationId);
  const type = settings?.depositType === 'fixed' ? 'fixed' : 'percent';
  const percent = settings?.depositPercent ?? 0;
  const fixed = settings?.depositFixed ?? 0;
  // The deposit is a share of the room, so a guest whose room is billed to a company is asked for none.
  const [roomWindow] = reservation.roomWindowId ? await db.select().from(folioWindows).where(eq(folioWindows.id, reservation.roomWindowId)) : [null];
  const roomCharge = roomWindow?.billTo === 'company' ? 0 : await roomChargeFor(reservationId);
  // A flat deposit can never ask for more than the room itself costs.
  const required = type === 'fixed' ? Math.min(cents(fixed), cents(roomCharge)) : percent > 0 ? cents(roomCharge * percent / 100) : 0;
  const paid = cents(depositRows(ledger).reduce((sum, row) => sum + row.remaining, 0));
  return {
    type, percent, fixed, refundDays: settings?.depositRefundDays ?? 0, required, paid,
    outstanding: Math.max(cents(required - paid), 0), invoiceId: invoice?.id ?? null,
  };
};

/**
 * What happens to the deposit when a booking is cancelled.
 * Cancelled early enough: deposits taken at the desk are refunded in the ledger. Deposits paid online are left alone
 * (the money is still at the gateway) and reported so staff return them there. Cancelled late: the deposit is kept.
 */
export const settleDepositOnCancel = async (reservationId, { now = new Date(), userId = null } = {}) => {
  const { reservation, settings, invoice, ledger } = await load(reservationId);
  const held = depositRows(ledger).filter((row) => row.remaining > 0);
  if (!invoice || held.length === 0) return { action: 'none', amount: 0 };

  const total = cents(held.reduce((sum, row) => sum + row.remaining, 0));
  const daysAhead = (new Date(reservation.arrivalDate).getTime() - now.getTime()) / DAY;
  if (daysAhead < (settings?.depositRefundDays ?? 0)) return { action: 'forfeited', amount: total };

  let refunded = 0;
  let online = 0;
  for (const { payment, remaining } of held) {
    if (payment.method === 'online') { online = cents(online + remaining); continue; }
    await addRefund(invoice.id, { paymentId: payment.id, amount: remaining, reason: 'Booking cancelled before the deposit cut-off' }, { recordedById: userId });
    refunded = cents(refunded + remaining);
  }
  if (refunded === 0) return { action: 'online-refund-needed', amount: online };
  return { action: 'refunded', amount: refunded, ...(online > 0 && { onlineRefundAmount: online }) };
};
