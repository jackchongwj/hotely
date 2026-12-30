import { isCompanyInvoice } from './folioWindows.service.js';
import crypto from 'node:crypto';
import { desc, eq, and, gt, lte, isNull, isNotNull } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { guests, hotelSettings, invoices, paymentLinks } from '../db/schema.js';
import { availableProviders, getProvider } from '../payments/index.js';
import { addPayment, PaymentError } from './payments.service.js';
import { sendPaymentLinkEmail, sendPaymentLinkReminderEmail, sendPaymentReceiptEmail } from './paymentEmails.js';
import { notifyAll } from './notification.service.js';
import { toClient } from '../utils/serialize.js';

const db = getDb();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HOUR = 60 * 60 * 1000;

export const publicAppUrl = () => (process.env.PUBLIC_APP_URL ?? 'http://localhost:5173').replace(/\/$/, '');
export const publicApiUrl = () => (process.env.PUBLIC_API_URL ?? `http://localhost:${process.env.PORT || 9000}`).replace(/\/$/, '');

const payUrl = (token) => `${publicAppUrl()}/pay/${token}`;
const round = (n) => Math.round(Number(n) * 100) / 100;

// A pending link past its expiry reads as expired without needing a background job to flip it.
const effectiveStatus = (link) => (link.status === 'pending' && new Date(link.expiresAt) <= new Date() ? 'expired' : link.status);

const present = (link) => toClient({ ...link, status: effectiveStatus(link), payUrl: payUrl(link.token) });

const loadByToken = async (token) => {
  const [link] = await db.select().from(paymentLinks).where(eq(paymentLinks.token, String(token ?? '')));
  if (!link) throw new PaymentError(404, 'This payment link was not found.');
  return link;
};

const hotelCurrency = async () => {
  const [hotel] = await db.select().from(hotelSettings).limit(1);
  return { name: hotel?.name ?? 'Hotel', currency: hotel?.currency ?? 'MYR', currencySymbol: hotel?.currencySymbol ?? 'RM' };
};

export const createLink = async (invoiceId, { amount, email, expiresInHours = 72, deposit = false, notify = true } = {}, createdById = null) => {
  const [invoice] = await db.select().from(invoices).where(eq(invoices.id, invoiceId));
  if (!invoice) throw new PaymentError(404, 'Invoice not found');
  if (invoice.status === 'void' || invoice.balance <= 0) throw new PaymentError(400, 'This invoice has nothing left to pay.');
  if (await isCompanyInvoice(invoice.id)) throw new PaymentError(400, 'Online payment links are for guest invoices. A company pays by transfer; record the payment when it arrives.');

  const wanted = amount === undefined || amount === null || amount === '' ? invoice.balance : round(amount);
  if (!(wanted > 0)) throw new PaymentError(400, 'Link amount must be greater than 0');
  if (wanted > round(invoice.balance)) throw new PaymentError(400, `Link amount cannot exceed the balance of ${round(invoice.balance).toFixed(2)}.`);

  const hours = Math.min(Math.max(Number(expiresInHours) || 72, 1), 24 * 30);
  const [guest] = invoice.guestId ? await db.select().from(guests).where(eq(guests.id, invoice.guestId)) : [null];
  const sentTo = notify ? (typeof email === 'string' && email.trim()) || guest?.email || null : null;

  const [link] = await db.insert(paymentLinks).values({
    token: crypto.randomBytes(24).toString('base64url'),
    invoiceId, amount: wanted, sentTo, createdById, isDeposit: deposit === true,
    expiresAt: new Date(Date.now() + hours * HOUR),
  }).returning();

  if (sentTo) sendPaymentLinkEmail({ ...guest, email: sentTo }, invoice, link, payUrl(link.token));
  return present(link);
};

/** How many hours before a link expires the guest is reminded. 0 turns reminders off. */
export const reminderHours = () => {
  const hours = Number(process.env.PAY_LINK_REMINDER_HOURS ?? 24);
  return Number.isFinite(hours) && hours > 0 ? hours : 0;
};

/**
 * Emails a reminder, once, for every emailed link that is still unpaid and expires within the window. A link only
 * just sent is left alone, and so is one whose invoice no longer owes what the link asks. Safe to run as often as you like.
 */
export const sendDueReminders = async ({ now = new Date(), windowHours = reminderHours(), notify = sendPaymentLinkReminderEmail } = {}) => {
  if (!(windowHours > 0)) return { sent: 0 };
  const due = await db.select().from(paymentLinks).where(and(
    eq(paymentLinks.status, 'pending'), isNotNull(paymentLinks.sentTo), isNull(paymentLinks.remindedAt),
    gt(paymentLinks.expiresAt, now), lte(paymentLinks.expiresAt, new Date(now.getTime() + windowHours * HOUR)),
    lte(paymentLinks.createdAt, new Date(now.getTime() - HOUR)),
  ));

  let sent = 0;
  for (const link of due) {
    const [invoice] = await db.select().from(invoices).where(eq(invoices.id, link.invoiceId));
    if (!invoice || invoice.status === 'void' || invoice.balance <= 0 || link.amount > round(invoice.balance)) continue;
    // Claim the link first, so two servers running this at once cannot both send.
    const [claimed] = await db.update(paymentLinks).set({ remindedAt: now }).where(and(eq(paymentLinks.id, link.id), isNull(paymentLinks.remindedAt))).returning();
    if (!claimed) continue;
    const [guest] = invoice.guestId ? await db.select().from(guests).where(eq(guests.id, invoice.guestId)) : [null];
    await notify({ ...guest, email: link.sentTo }, invoice, link, payUrl(link.token));
    sent += 1;
  }
  return { sent };
};

export const linksForInvoice = async (invoiceId) =>
  (await db.select().from(paymentLinks).where(eq(paymentLinks.invoiceId, invoiceId)).orderBy(desc(paymentLinks.createdAt))).map(present);

export const cancelLink = async (id) => {
  const [link] = await db.update(paymentLinks).set({ status: 'cancelled' })
    .where(and(eq(paymentLinks.id, UUID.test(id) ? id : '00000000-0000-0000-0000-000000000000'), eq(paymentLinks.status, 'pending'))).returning();
  if (!link) throw new PaymentError(404, 'No open link to cancel.');
  return present(link);
};

/** Gateways staff can offer right now, for the hotel's currency. Names only: no keys, no webhook details. */
export const availableGateways = async () => {
  const hotel = await hotelCurrency();
  return {
    currency: hotel.currency, currencySymbol: hotel.currencySymbol,
    providers: availableProviders(hotel.currency).map(({ id, label, description }) => ({ id, label, description })),
  };
};

/**
 * "Pay now": the guest is here and paying by card, wallet or online banking. Opens a gateway checkout for exactly this
 * amount and hands back where to send them; the payment is recorded by the gateway's own confirmation, not typed in.
 */
export const payNow = async (invoiceId, { provider, amount, deposit = false } = {}, createdById = null) => {
  const hotel = await hotelCurrency();
  if (!availableProviders(hotel.currency).some((p) => p.id === provider)) throw new PaymentError(400, 'That payment option is not available.');
  const link = await createLink(invoiceId, { amount, deposit: deposit === true, expiresInHours: 1, notify: false }, createdById);
  try {
    const { url } = await startCheckout(link.token, provider);
    return { url, link: present((await db.select().from(paymentLinks).where(eq(paymentLinks.id, link._id)))[0]) };
  } catch (error) {
    await db.delete(paymentLinks).where(eq(paymentLinks.id, link._id));
    throw error;
  }
};

/** What the guest sees at /pay/:token. Never includes contact details. */
export const getPayPage = async (token) => {
  const link = await loadByToken(token);
  const [invoice] = await db.select().from(invoices).where(eq(invoices.id, link.invoiceId));
  const [guest] = invoice.guestId ? await db.select().from(guests).where(eq(guests.id, invoice.guestId)) : [null];
  const hotel = await hotelCurrency();
  const status = effectiveStatus(link);
  return {
    link: { status, amount: link.amount, expiresAt: link.expiresAt, provider: link.provider },
    invoice: { invoiceNumber: invoice.invoiceNumber, total: invoice.total, balance: invoice.balance, status: invoice.status },
    hotel,
    guestFirstName: guest?.firstName ?? '',
    providers: status === 'pending'
      ? availableProviders(hotel.currency).map(({ id, label, description }) => ({ id, label, description }))
      : [],
  };
};

export const startCheckout = async (token, providerId) => {
  const link = await loadByToken(token);
  if (link.status === 'paid') throw new PaymentError(409, 'This link has already been paid.');
  if (effectiveStatus(link) !== 'pending') throw new PaymentError(410, 'This payment link is no longer active.');

  const [invoice] = await db.select().from(invoices).where(eq(invoices.id, link.invoiceId));
  if (invoice.status === 'void' || invoice.balance <= 0) throw new PaymentError(409, 'This invoice no longer has a balance to pay.');
  if (link.amount > round(invoice.balance)) throw new PaymentError(409, 'The invoice balance has changed. Ask the hotel for a new link.');

  const hotel = await hotelCurrency();
  const provider = getProvider(providerId);
  if (!provider || !provider.configured() || !provider.supports(hotel.currency)) throw new PaymentError(400, 'That payment option is not available.');

  const [guest] = invoice.guestId ? await db.select().from(guests).where(eq(guests.id, invoice.guestId)) : [null];
  const returnUrl = `${payUrl(link.token)}?return=1`;
  let checkout;
  try {
    checkout = await provider.createCheckout({
      link, invoice, guest, amount: link.amount, currency: hotel.currency,
      returnUrl, cancelUrl: payUrl(link.token), callbackUrl: `${publicApiUrl()}${provider.webhookPath}`,
    });
  } catch (err) {
    console.error(`${provider.id} checkout failed:`, err.message);
    throw new PaymentError(502, `${provider.label.split(' (')[0]} is not responding. Please try again or choose another option.`);
  }

  await db.update(paymentLinks).set({ provider: provider.id, providerRef: checkout.providerRef, providerUrl: checkout.url }).where(eq(paymentLinks.id, link.id));
  return { url: checkout.url };
};

/** Records a gateway-confirmed payment against the link's invoice. Safe to call more than once for the same event. */
export const settleFromEvent = async (providerId, event) => {
  if (!event?.paid) return { ignored: true };

  let link;
  if (UUID.test(event.linkId ?? '')) [link] = await db.select().from(paymentLinks).where(eq(paymentLinks.id, event.linkId));
  if (!link && event.providerRef) [link] = await db.select().from(paymentLinks).where(and(eq(paymentLinks.provider, providerId), eq(paymentLinks.providerRef, event.providerRef)));
  if (!link) return { ignored: true };

  const provider = getProvider(providerId);
  const { payment, invoice, duplicate } = await addPayment(link.invoiceId, {
    method: 'online', provider: providerId, providerRef: event.providerRef, amount: event.amount,
    reference: `${provider.label.split(' (')[0]} ${event.providerRef}`, isDeposit: link.isDeposit,
  }, { capToBalance: false });
  if (duplicate) return { duplicate: true };

  await db.update(paymentLinks).set({ status: 'paid', paidAt: new Date() }).where(eq(paymentLinks.id, link.id));

  const [guest] = invoice.guestId ? await db.select().from(guests).where(eq(guests.id, invoice.guestId)) : [null];
  const who = guest ? `${guest.firstName} ${guest.lastName}` : 'a guest';
  notifyAll('payment', 'Online payment received', `${who} paid ${event.amount.toFixed(2)} on invoice ${invoice.invoiceNumber} via ${provider.label.split(' (')[0]}.`, '/finance/billing').catch(() => {});
  sendPaymentReceiptEmail(guest, invoice, payment);
  return { paid: true };
};

/** The test gateway has no server of its own, so the pay page reports completion here. */
export const completeSandbox = async (token, providerRef) => {
  const provider = getProvider('sandbox');
  if (!provider.configured()) throw new PaymentError(404, 'The test gateway is switched off.');
  const link = await loadByToken(token);
  if (link.provider !== 'sandbox' || !providerRef || link.providerRef !== providerRef) throw new PaymentError(400, 'That test payment was not started for this link.');
  if (effectiveStatus(link) !== 'pending' && link.status !== 'paid') throw new PaymentError(410, 'This payment link is no longer active.');
  return settleFromEvent('sandbox', { providerRef, linkId: link.id, paid: true, amount: link.amount });
};
