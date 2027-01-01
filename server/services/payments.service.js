import { and, eq, sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { invoices, invoicePayments } from '../db/schema.js';
import { DESK_CHANNELS } from '../utils/paymentLabels.js';

const db = getDb();

export class PaymentError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const cents = (n) => Math.round(Number(n) * 100) / 100;
const clean = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * Checks what staff typed into the Take payment form and returns the fields to store.
 * Card and wallet payments need the terminal's approval code so the slip can be matched later.
 */
export const parseDeskPayment = (body = {}) => {
  const method = body.method === 'ewallet' ? 'wallet' : body.method;
  if (!DESK_CHANNELS.includes(method)) throw new PaymentError(400, 'Choose a payment method: cash, card, wallet, bank transfer or other.');

  const amount = cents(body.amount);
  if (!(amount > 0)) throw new PaymentError(400, 'Payment amount must be greater than 0');

  const entry = { method, amount, reference: clean(body.reference), isDeposit: body.isDeposit === true };

  if (method === 'card' || method === 'wallet') {
    entry.approvalCode = clean(body.approvalCode);
    if (!entry.approvalCode) throw new PaymentError(400, 'Enter the approval code printed by the terminal.');
  }
  if (method === 'card') {
    entry.cardBrand = clean(body.cardBrand) || null;
    const last4 = clean(body.cardLast4);
    if (last4 && !/^\d{4}$/.test(last4)) throw new PaymentError(400, 'Card last four digits must be exactly four digits.');
    entry.cardLast4 = last4 || null;
  }
  if (method === 'wallet') {
    entry.walletType = clean(body.walletType);
    if (!entry.walletType) throw new PaymentError(400, 'Choose which wallet was used (Apple Pay, Google Pay, Samsung Pay or other).');
  }
  return entry;
};

// The invoice totals are always rebuilt from the ledger, so they cannot drift from the payments listed under them.
const totalsFrom = (invoice, ledger) => {
  const amountPaid = cents(ledger.reduce((sum, row) => {
    if (row.status !== 'succeeded') return sum;
    return sum + (row.kind === 'refund' ? -row.amount : row.amount);
  }, 0));
  const balance = Math.max(cents(invoice.total - amountPaid), 0);
  let status = invoice.status;
  if (status !== 'void') {
    if (balance <= 0) status = 'paid';
    else if (amountPaid > 0) status = 'partial';
    else status = invoice.sentAt ? 'sent' : 'draft';
  }
  return { amountPaid, balance, status };
};

const lockInvoice = async (tx, invoiceId) => {
  const [invoice] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId)).for('update');
  if (!invoice) throw new PaymentError(404, 'Invoice not found');
  return invoice;
};

const settle = async (tx, invoice) => {
  const ledger = await tx.select().from(invoicePayments).where(eq(invoicePayments.invoiceId, invoice.id));
  const totals = totalsFrom(invoice, ledger);
  const [updated] = await tx.update(invoices).set({ ...totals, updatedAt: new Date() }).where(eq(invoices.id, invoice.id)).returning();
  return updated;
};

/** Rebuilds an invoice's paid amount, balance and status from its payments, after its total has changed. */
/** Same as resettleInvoice, inside a transaction the caller already holds. */
export const settleInvoiceIn = async (tx, invoiceId) => settle(tx, await lockInvoice(tx, invoiceId));

export const resettleInvoice = (invoiceId) => db.transaction(async (tx) => settle(tx, await lockInvoice(tx, invoiceId)));

/**
 * Adds a payment to an invoice.
 * - `capToBalance` (desk payments) trims the amount to what is still owed. Gateway payments are money already
 *   taken, so they are recorded in full.
 * - A payment carrying a provider reference that was already recorded is ignored, which makes replayed
 *   webhooks harmless. `duplicate: true` tells the caller.
 */
/** addPayment's work, inside a transaction the caller already holds (so several invoices can be paid all or nothing). */
export const addPaymentIn = async (tx, invoiceId, entry, { recordedById = null, capToBalance = true } = {}) => {
  const invoice = await lockInvoice(tx, invoiceId);
  if (invoice.status === 'void') throw new PaymentError(400, 'Cannot record payment on a voided invoice');

  let amount = entry.amount;
  if (capToBalance) {
    if (invoice.status === 'paid') throw new PaymentError(400, 'Invoice is already fully paid');
    amount = Math.min(amount, cents(invoice.balance));
  }
  if (!(amount > 0)) throw new PaymentError(400, 'Payment amount must be greater than 0');

  const [payment] = await tx.insert(invoicePayments).values({
    invoiceId, kind: 'payment', status: 'succeeded', paidAt: new Date(), recordedById, ...entry, amount,
  }).returning();
  return { payment, invoice: await settle(tx, invoice), duplicate: false };
};

export const addPayment = async (invoiceId, entry, { recordedById = null, capToBalance = true } = {}) => {
  try {
    return await db.transaction((tx) => addPaymentIn(tx, invoiceId, entry, { recordedById, capToBalance }));
  } catch (err) {
    // 23505 = the (provider, provider_ref, kind) index: this gateway payment was already recorded.
    // drizzle wraps the driver error, so the code can be on the error or on its cause.
    if ((err?.code === '23505' || err?.cause?.code === '23505') && entry.providerRef) {
      const [existing] = await db.select().from(invoicePayments).where(and(
        eq(invoicePayments.provider, entry.provider), eq(invoicePayments.providerRef, entry.providerRef), eq(invoicePayments.kind, 'payment'),
      ));
      const [invoice] = await db.select().from(invoices).where(eq(invoices.id, invoiceId));
      return { payment: existing, invoice, duplicate: true };
    }
    throw err;
  }
};

/** Returns part or all of one payment. Money taken online has to be returned from the gateway's dashboard too. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const addRefund = async (invoiceId, { paymentId, amount, reason }, { recordedById = null } = {}) => {
  const why = clean(reason);
  if (!why) throw new PaymentError(400, 'Give a reason for the refund.');
  const refundAmount = cents(amount);
  if (!(refundAmount > 0)) throw new PaymentError(400, 'Refund amount must be greater than 0');
  if (!UUID.test(paymentId ?? '')) throw new PaymentError(404, 'Payment not found on this invoice');

  return db.transaction(async (tx) => {
    const invoice = await lockInvoice(tx, invoiceId);
    const [original] = await tx.select().from(invoicePayments)
      .where(and(eq(invoicePayments.id, paymentId), eq(invoicePayments.invoiceId, invoiceId)));
    if (!original) throw new PaymentError(404, 'Payment not found on this invoice');
    if (original.kind !== 'payment' || original.status !== 'succeeded') throw new PaymentError(400, 'Only a completed payment can be refunded.');
    if (original.method === 'ota') throw new PaymentError(400, `This was collected by ${original.otaName ?? 'the platform'}, so any refund is handled by the platform, not here.`);

    const [{ refunded }] = await tx.select({ refunded: sql`coalesce(sum(${invoicePayments.amount}), 0)::float` })
      .from(invoicePayments).where(and(eq(invoicePayments.refundOfId, original.id), eq(invoicePayments.kind, 'refund')));
    const remaining = cents(original.amount - refunded);
    if (refundAmount > remaining) {
      throw new PaymentError(400, remaining > 0 ? `Only ${remaining.toFixed(2)} of this payment is left to refund.` : 'This payment has already been fully refunded.');
    }

    const [refund] = await tx.insert(invoicePayments).values({
      invoiceId, kind: 'refund', status: 'succeeded', method: original.method, amount: refundAmount,
      reference: `Refund: ${why}`, refundOfId: original.id, provider: original.provider,
      cardBrand: original.cardBrand, cardLast4: original.cardLast4, walletType: original.walletType,
      paidAt: new Date(), recordedById,
    }).returning();
    return { refund, invoice: await settle(tx, invoice), onlineRefundNeeded: original.method === 'online' };
  });
};
