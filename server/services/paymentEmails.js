import { eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { reservations, roomDetails } from '../db/schema.js';
import { send, toText, esc, getHotel, baseLayout, greeting, infoTable, badge, divider, signOff } from './email.service.js';

const db = getDb();

// What the guest receives about money: the pay link, the receipt, a refund, and what became of the deposit on a
// cancellation. The render functions are pure (data in, { subject, html, text } out) so they can be tested without
// a mailbox; the send functions below load what they need and hand the result to the mail transport.

const TIME_ZONE = process.env.HOTEL_TIMEZONE || 'Asia/Kuala_Lumpur';
const GREEN = '#16a34a', BLUE = '#1d4ed8', AMBER = '#d97706';

const when = (value, { time = true } = {}) => new Date(value).toLocaleString('en-MY', {
  timeZone: TIME_ZONE, day: 'numeric', month: 'short', year: 'numeric',
  ...(time ? { hour: 'numeric', minute: '2-digit', hour12: true } : {}),
});
const day = (value) => new Date(value).toLocaleDateString('en-MY', { timeZone: TIME_ZONE, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

const moneyOf = (hotel) => (n) => `${hotel.currencySymbol ?? '$'}${Number(n).toFixed(2)}`;
const receiptNumber = (payment) => `RCP-${String(payment.id ?? '').slice(0, 8).toUpperCase()}`;

const PROVIDERS = { billplz: 'Online banking / DuitNow (Billplz)', stripe: 'Card or wallet (Stripe)', sandbox: 'Test gateway' };

/** How the guest paid, in their words: "Visa ending 4421", "Apple Pay", "Online banking / DuitNow (Billplz)". */
const howPaid = (p) => {
  switch (p.method) {
    case 'card': return p.cardBrand && p.cardLast4 ? `${p.cardBrand} ending ${p.cardLast4}` : 'Card';
    case 'wallet': return p.walletType || 'Mobile wallet';
    case 'online': return PROVIDERS[p.provider] ?? 'Online payment';
    case 'bank_transfer': return 'Bank transfer';
    case 'cash': return 'Cash';
    default: return 'Payment';
  }
};

const stayRows = (stay, hotel) => !stay ? [] : [
  ['Reservation', `<strong style="font-family:monospace">${esc(stay.reservationId)}</strong>`],
  ...(stay.roomType ? [['Room', esc(stay.roomType)]] : []),
  ['Check-in', `${day(stay.arrivalDate)} from ${esc(hotel.checkInTime || '14:00')}`],
  ['Check-out', `${day(stay.departureDate)} by ${esc(hotel.checkOutTime || '11:00')}`],
  ...(stay.daysOfStay ? [['Nights', stay.daysOfStay]] : []),
];

const wrap = (hotel, accent, body) => baseLayout({ hotelName: esc(hotel.name), address: esc(hotel.address), accent, body });
const done = (subject, html) => ({ subject, html, text: toText(html) });
const paragraph = (html, style = 'font-size:15px;color:#374151') => `<p style="margin:0 0 16px;${style}">${html}</p>`;
const note = (html) => `${divider()}<p style="margin:0;font-size:13px;color:#6b7280;line-height:1.6">${html}</p>`;

const depositPolicy = (hotel) => hotel.depositRefundDays > 0
  ? `A deposit is held against your stay and is refunded in full if you cancel at least ${hotel.depositRefundDays} days before arrival. It is deducted from your final bill.`
  : 'A deposit is held against your stay and is deducted from your final bill.';

// ─── Receipt ──────────────────────────────────────────────────────────────────

/** Money a booking platform collected is not ours to receipt; a failed attempt or a refund is not a receipt either. */
export const shouldEmailReceipt = (guest, payment) =>
  Boolean(guest?.email) && payment.kind !== 'refund' && payment.method !== 'ota' && (payment.status ?? 'succeeded') === 'succeeded';

export const renderReceipt = ({ hotel, guest, stay, invoice, payment }) => {
  const fmt = moneyOf(hotel);
  const paid = invoice.balance <= 0;
  const detail = howPaid(payment);
  const reference = payment.reference && payment.reference !== detail ? payment.reference : null;
  const number = receiptNumber(payment);
  const subject = payment.isDeposit
    ? `Deposit received, receipt ${number} – ${hotel.name || 'Hotel'}`
    : `Receipt ${number} – ${hotel.name || 'Hotel'}`;

  const html = wrap(hotel, GREEN, `
    ${greeting(guest.firstName)}
    ${paragraph(payment.isDeposit ? 'Thank you. We have received your deposit and your booking is secured.' : 'Thank you. We have received your payment.')}
    ${badge(paid ? 'PAID IN FULL' : payment.isDeposit ? 'DEPOSIT RECEIVED' : 'PAYMENT RECEIVED', paid ? GREEN : BLUE)}
    ${infoTable([
      ['Receipt no.', `<strong style="font-family:monospace">${number}</strong>`],
      ['Received', when(payment.paidAt)],
      ['For', payment.isDeposit ? 'Booking deposit' : 'Your stay'],
      ['Paid with', esc(detail)],
      ...(reference ? [['Reference', esc(reference)]] : []),
      ['Amount', `<strong>${fmt(payment.amount)}</strong>`],
    ])}
    ${infoTable(stayRows(stay, hotel))}
    ${infoTable([
      ['Invoice', `<span style="font-family:monospace">${esc(invoice.invoiceNumber)}</span>`],
      ['Invoice total', fmt(invoice.total)],
      ['Paid so far', fmt(invoice.amountPaid)],
      ['Balance to pay', `<strong style="color:${paid ? GREEN : '#dc2626'}">${fmt(Math.max(invoice.balance, 0))}</strong>`],
    ])}
    ${payment.isDeposit ? note(esc(depositPolicy(hotel))) : paid
      ? note('Your stay is fully paid. We look forward to welcoming you.')
      : note(`The remaining ${fmt(invoice.balance)} is due by check-out. You can settle it at the front desk by card, mobile wallet, cash or bank transfer.`)}
    ${signOff(esc(hotel.name || 'Hotel Team'))}
  `);
  return done(subject, html);
};

// ─── Pay link ─────────────────────────────────────────────────────────────────

export const renderPayLink = ({ hotel, guest, stay, invoice, link, url }) => {
  const fmt = moneyOf(hotel);
  const what = link.isDeposit ? 'deposit' : 'balance';
  const host = (() => { try { return new URL(url).host; } catch { return ''; } })();
  const subject = `Pay your ${what} of ${fmt(link.amount)}${stay ? ` – ${stay.reservationId}` : ''} · ${hotel.name || 'Hotel'}`;

  const html = wrap(hotel, BLUE, `
    ${greeting(guest.firstName)}
    ${paragraph(link.isDeposit
      ? `To secure your booking, please pay the deposit of <strong>${fmt(link.amount)}</strong>.`
      : `You can pay <strong>${fmt(link.amount)}</strong> for your stay securely online.`)}
    ${infoTable([
      ...stayRows(stay, hotel),
      ['Invoice', `<span style="font-family:monospace">${esc(invoice.invoiceNumber)}</span>`],
      [link.isDeposit ? 'Deposit due' : 'Amount due', `<strong>${fmt(link.amount)}</strong>`],
      ['Link valid until', when(link.expiresAt)],
    ])}
    <p style="margin:24px 0">
      <a href="${esc(url)}" style="background:${BLUE};color:#ffffff;text-decoration:none;padding:13px 26px;border-radius:6px;font-weight:600;font-size:15px;display:inline-block">Pay ${fmt(link.amount)}</a>
    </p>
    ${paragraph(`If the button does not work, copy this address into your browser:<br><span style="word-break:break-all">${esc(url)}</span>`, 'font-size:12px;color:#6b7280')}
    ${note(`You choose how to pay on the next page. The page opens on ${esc(host || 'our website')}. We never ask for card details by email or phone. If the link has expired, contact us and we will send a new one.${link.isDeposit && hotel.depositRefundDays > 0 ? ` ${esc(depositPolicy(hotel))}` : ''}`)}
    ${signOff(esc(hotel.name || 'Hotel Team'))}
  `);
  return done(subject, html);
};

// ─── Refund ───────────────────────────────────────────────────────────────────

const refundDestination = (refund) => {
  switch (refund.method) {
    case 'card': case 'wallet': return `It is going back to your ${esc(howPaid(refund))}. Banks usually show it within 5 to 10 working days.`;
    case 'online': return 'We will return it to the same account or card you paid with. Please allow a few working days.';
    case 'bank_transfer': return 'It is being returned by bank transfer to the account you paid from.';
    case 'cash': return 'The cash is handed back to you at the hotel.';
    default: return 'We will return it the way you paid.';
  }
};

export const renderRefund = ({ hotel, guest, stay, invoice, refund }) => {
  const fmt = moneyOf(hotel);
  const reason = String(refund.reference ?? '').replace(/^Refund:\s*/i, '');
  const subject = `Refund of ${fmt(refund.amount)} – ${hotel.name || 'Hotel'}`;
  const html = wrap(hotel, AMBER, `
    ${greeting(guest.firstName)}
    ${paragraph(`We have refunded <strong>${fmt(refund.amount)}</strong>${stay ? ` on your booking ${esc(stay.reservationId)}` : ''}.`)}
    ${badge('REFUND ISSUED', AMBER)}
    ${infoTable([
      ['Refunded', `<strong>${fmt(refund.amount)}</strong>`],
      ['Date', when(refund.paidAt)],
      ['Back to', esc(howPaid(refund))],
      ...(reason ? [['Reason', esc(reason)]] : []),
      ['Invoice', `<span style="font-family:monospace">${esc(invoice.invoiceNumber)}</span>`],
      ['Paid after refund', fmt(invoice.amountPaid)],
    ])}
    ${note(refundDestination(refund))}
    ${signOff(esc(hotel.name || 'Hotel Team'))}
  `);
  return done(subject, html);
};

// ─── Cancellation and the deposit ─────────────────────────────────────────────

export const renderCancellation = ({ hotel, guest, stay, deposit }) => {
  const fmt = moneyOf(hotel);
  const lines = [];
  if (deposit.action === 'refunded') {
    lines.push(`Your deposit of <strong>${fmt(deposit.amount)}</strong> has been refunded to the way you paid it. Card refunds take 5 to 10 working days to appear on your statement.`);
    if (deposit.onlineRefundAmount) lines.push(`A further <strong>${fmt(deposit.onlineRefundAmount)}</strong>, which you paid online, will be returned to the account you paid from.`);
  } else if (deposit.action === 'online-refund-needed') {
    lines.push(`Your deposit of <strong>${fmt(deposit.amount)}</strong>, which you paid online, will be returned to the account you paid from. Please allow a few working days.`);
  } else if (deposit.action === 'forfeited') {
    lines.push(`Because the booking was cancelled less than ${hotel.depositRefundDays} days before arrival, your deposit of <strong>${fmt(deposit.amount)}</strong> is not refundable under the hotel's policy.`);
  }

  const html = wrap(hotel, '#6b7280', `
    ${greeting(guest.firstName)}
    ${paragraph(`Your booking${stay ? ` <strong style="font-family:monospace">${esc(stay.reservationId)}</strong>` : ''} has been cancelled.`)}
    ${badge('CANCELLED', '#6b7280')}
    ${infoTable(stayRows(stay, hotel))}
    ${lines.map((l) => paragraph(l)).join('')}
    ${note('If this was not what you wanted, or you have a question about the deposit, please contact the hotel and we will help.')}
    ${signOff(esc(hotel.name || 'Hotel Team'))}
  `);
  return done(`Booking${stay ? ` ${stay.reservationId}` : ''} cancelled – ${hotel.name || 'Hotel'}`, html);
};

// ─── Sending ──────────────────────────────────────────────────────────────────

// These run in the background after the staff action has already succeeded, so a failure is logged, never thrown.
const deliver = async (label, build) => {
  try {
    const mail = await build();
    if (mail) await send(mail);
  } catch (err) {
    if (!err.logged) console.error(`[email] ${label} not sent: ${err.message}`);
  }
};

const stayOf = async (reservationId) => {
  if (!reservationId) return null;
  const [row] = await db.select({ reservation: reservations, roomType: roomDetails.name })
    .from(reservations).leftJoin(roomDetails, eq(reservations.roomTypeId, roomDetails.id)).where(eq(reservations.id, reservationId));
  return row ? { reservationId: row.reservation.reservationId, roomType: row.roomType, arrivalDate: row.reservation.arrivalDate, departureDate: row.reservation.departureDate, daysOfStay: row.reservation.daysOfStay } : null;
};

export const sendPaymentReceiptEmail = (guest, invoice, payment) => deliver('Payment receipt', async () => {
  if (!shouldEmailReceipt(guest, payment)) return null;
  const hotel = await getHotel();
  return { to: guest.email, ...renderReceipt({ hotel, guest, stay: await stayOf(invoice.reservationId), invoice, payment }) };
});

export const sendPaymentLinkEmail = (guest, invoice, link, url) => deliver('Pay link', async () => {
  if (!guest?.email) return null;
  const hotel = await getHotel();
  return { to: guest.email, ...renderPayLink({ hotel, guest, stay: await stayOf(invoice.reservationId), invoice, link, url }) };
});

export const sendRefundEmail = (guest, invoice, refund) => deliver('Refund notice', async () => {
  if (!guest?.email || refund.method === 'ota') return null;
  const hotel = await getHotel();
  return { to: guest.email, ...renderRefund({ hotel, guest, stay: await stayOf(invoice.reservationId), invoice, refund }) };
});

/** Sent only when a deposit was involved: a cancellation with no money to explain is left to the booking platform or desk. */
export const sendCancellationEmail = (guest, reservation, deposit) => deliver('Cancellation notice', async () => {
  if (!guest?.email || !['refunded', 'forfeited', 'online-refund-needed'].includes(deposit?.action)) return null;
  const hotel = await getHotel();
  return { to: guest.email, ...renderCancellation({ hotel, guest, stay: await stayOf(reservation.id), deposit }) };
});
