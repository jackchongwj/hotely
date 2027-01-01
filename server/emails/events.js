import { esc, infoTable, badge, divider } from './layout.js';
import { renderTemplate } from './engine.js';
import { day, when, moneyOf, howPaid } from './format.js';

// The guest emails the system sends. Each has an editable template (subject + body); what the template can mention
// is listed here, along with how those values are worked out from a booking, payment or invoice. The default wording
// is what a hotel gets until somebody edits it.

const GREEN = '#16a34a', BLUE = '#1d4ed8', AMBER = '#d97706', TEAL = '#0f766e', GREY = '#374151', SLATE = '#6b7280';

const COMMON = {
  'guest.firstName': "The guest's first name",
  'guest.lastName': "The guest's last name",
  'hotel.name': 'Hotel name',
  'hotel.address': 'Hotel address',
  'hotel.phone': 'Hotel phone number',
  'hotel.email': 'Hotel email address',
  'hotel.website': 'Hotel website',
  'hotel.checkInTime': 'Check-in time',
  'hotel.checkOutTime': 'Check-out time',
  'hotel.enquiries': 'A line giving the hotel phone and email, left out if neither is set',
};
const STAY = {
  'reservation.id': 'Reservation number, e.g. R0042',
  'reservation.room': 'Room type booked',
  'reservation.checkIn': 'Arrival date',
  'reservation.checkOut': 'Departure date',
  'reservation.nights': 'Number of nights',
};

const enquiries = (hotel) => {
  const phone = hotel.phone?.trim(), email = hotel.email?.trim();
  if (phone && email) return `For enquiries, call ${phone} or email ${email}.`;
  if (phone) return `For enquiries, call ${phone}.`;
  if (email) return `For enquiries, email ${email}.`;
  return '';
};

const commonVars = ({ hotel, guest }) => ({
  'guest.firstName': guest.firstName ?? '', 'guest.lastName': guest.lastName ?? '',
  'hotel.name': hotel.name ?? '', 'hotel.address': hotel.address ?? '', 'hotel.phone': hotel.phone ?? '', 'hotel.email': hotel.email ?? '',
  'hotel.website': hotel.website ?? '', 'hotel.checkInTime': hotel.checkInTime || '14:00', 'hotel.checkOutTime': hotel.checkOutTime || '11:00',
  'hotel.enquiries': enquiries(hotel),
});

const stayVars = (stay) => !stay ? {} : {
  'reservation.id': stay.reservationId ?? '', 'reservation.room': stay.roomType ?? '',
  'reservation.checkIn': stay.arrivalDate ? day(stay.arrivalDate) : '', 'reservation.checkOut': stay.departureDate ? day(stay.departureDate) : '',
  'reservation.nights': stay.daysOfStay ?? '',
};

const stayRows = (stay, hotel) => !stay ? [] : [
  ['Reservation', `<strong style="font-family:monospace">${esc(stay.reservationId)}</strong>`],
  ...(stay.roomType ? [['Room', esc(stay.roomType)]] : []),
  ['Check-in', `${day(stay.arrivalDate)} from ${esc(hotel.checkInTime || '14:00')}`],
  ['Check-out', `${day(stay.departureDate)} by ${esc(hotel.checkOutTime || '11:00')}`],
  ...(stay.daysOfStay ? [['Nights', stay.daysOfStay]] : []),
];

const badgeBlock = (text, color) => `<div style="margin:0 0 4px">${badge(esc(text), color)}</div>`;
const SIGNOFF = 'Warm regards,\n{{hotel.name}}';
const depositPolicy = (hotel) => hotel.depositRefundDays > 0
  ? `A deposit is held against your stay and is refunded in full if you cancel at least ${hotel.depositRefundDays} days before arrival. It is deducted from your final bill.`
  : 'A deposit is held against your stay and is deducted from your final bill.';

const sampleGuest = { firstName: 'Aisha', lastName: 'Rahman', email: 'aisha@example.com' };
const iso = (offsetDays) => new Date(Date.now() + offsetDays * 86400000).toISOString();
const sampleStay = () => ({ reservationId: 'R0042', roomType: 'Deluxe', arrivalDate: iso(14), departureDate: iso(16), daysOfStay: 2, numAdults: 2 });
const sampleInvoice = { invoiceNumber: 'INV-0042', total: 400, amountPaid: 120, balance: 280, status: 'partial' };
const samplePayment = { id: '9f1c2a7e-0000-4000-8000-000000000000', method: 'card', kind: 'payment', amount: 120, cardBrand: 'Visa', cardLast4: '4421', reference: 'VISA-4421', isDeposit: true };

// ─── Booking, check-in, check-out ─────────────────────────────────────────────

const bookingConfirmation = {
  key: 'booking_confirmation', name: 'Booking confirmation', when: 'When a reservation is made', accent: BLUE,
  tokens: { ...COMMON, ...STAY, 'reservation.adults': 'Number of adults' }, blocks: ['badge', 'details'],
  defaults: {
    subject: 'Booking Confirmed – {{reservation.id}} · {{hotel.name}}',
    body: `Dear {{guest.firstName}},\n\nYour booking has been confirmed. Please save this email as your booking reference.\n\n{{badge}}\n\n{{details}}\n\nCheck-in is from {{hotel.checkInTime}} and check-out is by {{hotel.checkOutTime}}.\n\n{{hotel.enquiries}}\n\n${SIGNOFF}`,
  },
  build: ({ hotel, guest, stay }) => ({
    vars: { ...commonVars({ hotel, guest }), ...stayVars(stay), 'reservation.adults': stay.numAdults ?? '' },
    blocks: {
      badge: badgeBlock('CONFIRMED', GREEN),
      details: infoTable([
        ['Reservation ID', `<strong style="font-family:monospace">${esc(stay.reservationId)}</strong>`],
        ['Room Type', esc(stay.roomType ?? '—')], ['Check-In', day(stay.arrivalDate)], ['Check-Out', day(stay.departureDate)],
        ['Nights', stay.daysOfStay ?? 1], ['Adults', stay.numAdults ?? '—'],
      ]),
    },
  }),
  sample: () => ({ stay: sampleStay() }),
};

const checkIn = {
  key: 'check_in', name: 'Check-in welcome', when: 'When a guest is checked in', accent: TEAL,
  tokens: { ...COMMON, ...STAY, 'room.number': 'Room number the guest was given' }, blocks: ['badge', 'details'],
  defaults: {
    subject: "Welcome! You're checked in – Room {{room.number}}",
    body: `Dear {{guest.firstName}},\n\nYou have successfully checked in. Enjoy your stay!\n\n{{badge}}\n\n{{details}}\n\nCheck-out is by {{hotel.checkOutTime}}. Late check-out is available on request.\n\n{{hotel.enquiries}}\n\n${SIGNOFF}`,
  },
  build: ({ hotel, guest, stay, roomNumber }) => ({
    vars: { ...commonVars({ hotel, guest }), ...stayVars(stay), 'room.number': roomNumber ?? '' },
    blocks: {
      badge: badgeBlock('CHECKED IN', TEAL),
      details: infoTable([
        ['Room Number', `<strong style="font-size:18px">#${esc(roomNumber ?? '—')}</strong>`], ['Reservation', esc(stay.reservationId)],
        ['Check-Out', day(stay.departureDate)], ['Nights', stay.daysOfStay ?? 1],
      ]),
    },
  }),
  sample: () => ({ stay: { ...sampleStay(), arrivalDate: iso(0), departureDate: iso(2) }, roomNumber: 204 }),
};

const checkOut = {
  key: 'check_out', name: 'Check-out summary', when: 'When a guest is checked out', accent: GREY,
  tokens: { ...COMMON, ...STAY, 'stay.total': 'Total charged for the stay' }, blocks: ['badge', 'details'],
  defaults: {
    subject: 'Thank you for staying with us – {{hotel.name}}',
    body: `Dear {{guest.firstName}},\n\nThank you for your stay! We hope you had a wonderful experience and look forward to welcoming you back.\n\n{{badge}}\n\n{{details}}\n\nYour invoice will be sent separately. {{hotel.enquiries}}\n\n${SIGNOFF}`,
  },
  build: ({ hotel, guest, stay, total }) => {
    const money = total != null ? moneyOf(hotel)(total) : '—';
    return {
      vars: { ...commonVars({ hotel, guest }), ...stayVars(stay), 'stay.total': money },
      blocks: {
        badge: badgeBlock('CHECKED OUT', GREY),
        details: infoTable([['Reservation', esc(stay.reservationId)], ['Nights stayed', stay.daysOfStay ?? 1], ['Total', money]]),
      },
    };
  },
  sample: () => ({ stay: { ...sampleStay(), arrivalDate: iso(-2), departureDate: iso(0) }, total: 378 }),
};

const bankBlock = (hotel, reference) => (hotel.bankName || hotel.bankAccountNumber) ? `
      ${divider()}
      <p style="margin:0 0 10px;font-size:13px;font-weight:600;color:#374151">Bank Transfer Details</p>
      <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:14px 18px;font-size:13px;color:#14532d;line-height:1.8">
        <strong>Bank:</strong> ${esc(hotel.bankName || 'Maybank')}<br>
        <strong>Account Name:</strong> ${esc(hotel.bankAccountName || '')}<br>
        <strong>Account Number:</strong> ${esc(hotel.bankAccountNumber || '')}<br>
        <strong>Reference:</strong> <span style="font-family:monospace;font-weight:700">${esc(reference)}</span>
      </div>
      <p style="margin:10px 0 0;font-size:12px;color:#6b7280">Please include the invoice number as your payment reference.</p>` : '';

// ─── Invoice ──────────────────────────────────────────────────────────────────

const invoiceEmail = {
  key: 'invoice', name: 'Invoice', when: 'When staff send an invoice', accent: BLUE,
  tokens: {
    ...COMMON, 'invoice.number': 'Invoice number', 'invoice.total': 'Invoice total', 'invoice.paid': 'Amount paid so far',
    'invoice.balance': 'Balance still to pay', 'invoice.status': 'Paid, partial, sent…', 'invoice.dueDate': 'Due date',
  },
  blocks: ['details', 'paymentInfo'],
  defaults: {
    subject: 'Invoice {{invoice.number}} – {{hotel.name}}',
    body: `Dear {{guest.firstName}},\n\nPlease find your invoice attached to this email.\n\n{{details}}\n\n{{paymentInfo}}\n\n${SIGNOFF}`,
  },
  build: ({ hotel, guest, invoice, reservationCode }) => {
    const fmt = moneyOf(hotel);
    const status = String(invoice.status ?? '').replace(/^./, (c) => c.toUpperCase());
    const due = invoice.dueDate ? new Date(invoice.dueDate).toLocaleDateString('en-MY') : '';
    const bank = bankBlock(hotel, invoice.invoiceNumber);
    return {
      vars: {
        ...commonVars({ hotel, guest }), 'invoice.number': invoice.invoiceNumber, 'invoice.total': fmt(invoice.total), 'invoice.paid': fmt(invoice.amountPaid),
        'invoice.balance': fmt(Math.max(invoice.balance, 0)), 'invoice.status': status, 'invoice.dueDate': due,
      },
      blocks: {
        details: infoTable([
          ['Invoice No.', `<strong style="font-family:monospace">${esc(invoice.invoiceNumber)}</strong>`],
          ...(reservationCode ? [['Reservation', esc(reservationCode)]] : []),
          ['Total', fmt(invoice.total)], ['Amount Paid', fmt(invoice.amountPaid)],
          ['Balance Due', `<strong style="color:${invoice.balance <= 0 ? GREEN : '#dc2626'}">${fmt(Math.max(invoice.balance, 0))}</strong>`],
          ['Status', esc(status)], ...(due ? [['Due date', due]] : []),
        ]),
        paymentInfo: invoice.balance > 0 ? bank : `${divider()}<p style="margin:0;font-size:14px;color:${GREEN};font-weight:600">✓ Invoice fully paid, thank you!</p>`,
      },
    };
  },
  sample: () => ({ invoice: { ...sampleInvoice, dueDate: iso(16) }, reservationCode: 'R0042' }),
};

// ─── Money: pay link, reminder, receipt, refund, cancellation ─────────────────

const payLinkBuild = (reminder) => ({ hotel, guest, stay, invoice, link, url }) => {
  const fmt = moneyOf(hotel);
  const what = link.isDeposit ? 'deposit' : 'balance';
  const host = (() => { try { return new URL(url).host; } catch { return ''; } })();
  const expires = when(link.expiresAt);
  const intro = reminder
    ? `This is a friendly reminder that your payment link for the ${what} of **${fmt(link.amount)}** expires on **${expires}**.${link.isDeposit ? ' Your booking is not secured until the deposit is paid.' : ''}`
    : link.isDeposit ? `To secure your booking, please pay the deposit of **${fmt(link.amount)}**.` : `You can pay **${fmt(link.amount)}** for your stay securely online.`;
  const note = `You choose how to pay on the next page, which opens on ${host || 'our website'}. We never ask for card details by email or phone. If the link has expired, contact us and we will send a new one.${link.isDeposit && hotel.depositRefundDays > 0 ? ` ${depositPolicy(hotel)}` : ''}`;
  return {
    vars: {
      ...commonVars({ hotel, guest }), ...stayVars(stay), 'invoice.number': invoice.invoiceNumber, 'link.what': what, 'link.amount': fmt(link.amount),
      'link.expires': expires, 'link.url': url, 'link.host': host, 'link.intro': intro, 'link.note': note,
    },
    blocks: {
      details: infoTable([
        ...stayRows(stay, hotel), ['Invoice', `<span style="font-family:monospace">${esc(invoice.invoiceNumber)}</span>`],
        [link.isDeposit ? 'Deposit due' : 'Amount due', `<strong>${fmt(link.amount)}</strong>`], ['Link valid until', expires],
      ]),
      button: `<p style="margin:24px 0"><a href="${esc(url)}" style="background:${BLUE};color:#ffffff;text-decoration:none;padding:13px 26px;border-radius:6px;font-weight:600;font-size:15px;display:inline-block">Pay ${fmt(link.amount)}</a></p>`,
    },
  };
};
const payLinkTokens = {
  ...COMMON, ...STAY, 'invoice.number': 'Invoice number', 'link.what': '"deposit" or "balance"', 'link.amount': 'Amount the link asks for',
  'link.expires': 'When the link stops working', 'link.url': 'The payment address', 'link.host': 'Website the link opens on',
  'link.intro': 'A sentence asking for the deposit or balance', 'link.note': 'How paying works, and the deposit rule',
};
const payLinkSample = () => ({ stay: sampleStay(), invoice: sampleInvoice, link: { amount: 120, isDeposit: true, expiresAt: iso(3) }, url: 'https://hotel.example/pay/sample-link' });

const payLink = {
  key: 'pay_link', name: 'Pay link', when: 'When staff email a guest a link to pay', accent: BLUE,
  tokens: payLinkTokens, blocks: ['details', 'button'],
  defaults: {
    subject: 'Pay your {{link.what}} of {{link.amount}} – {{reservation.id}} · {{hotel.name}}',
    body: `Dear {{guest.firstName}},\n\n{{link.intro}}\n\n{{details}}\n\n{{button}}\n\nIf the button does not work, copy this address into your browser:\n{{link.url}}\n\n{{link.note}}\n\n${SIGNOFF}`,
  },
  build: payLinkBuild(false), sample: payLinkSample,
};

const payLinkReminder = {
  key: 'pay_link_reminder', name: 'Pay link reminder', when: 'Once, shortly before an unpaid link expires', accent: BLUE,
  tokens: payLinkTokens, blocks: ['details', 'button'],
  defaults: {
    subject: 'Reminder: pay your {{link.what}} of {{link.amount}} by {{link.expires}} – {{reservation.id}} · {{hotel.name}}',
    body: `Dear {{guest.firstName}},\n\n{{link.intro}}\n\n{{details}}\n\n{{button}}\n\nIf the button does not work, copy this address into your browser:\n{{link.url}}\n\n{{link.note}}\n\n${SIGNOFF}`,
  },
  build: payLinkBuild(true), sample: payLinkSample,
};

const receiptNumber = (payment) => `RCP-${String(payment.id ?? '').slice(0, 8).toUpperCase()}`;

const paymentReceipt = {
  key: 'payment_receipt', name: 'Payment receipt', when: 'After each payment at the desk or online', accent: GREEN,
  tokens: {
    ...COMMON, ...STAY, 'receipt.number': 'Receipt number', 'receipt.title': '"Receipt" or "Deposit received, receipt"', 'receipt.intro': 'A thank-you sentence',
    'receipt.note': 'What happens next: the deposit rule, or what is still owed', 'payment.amount': 'Amount paid', 'payment.method': 'How they paid, e.g. Visa ending 4421',
    'payment.reference': 'Payment reference', 'payment.receivedAt': 'Date and time received', 'payment.purpose': '"Booking deposit" or "Your stay"',
    'invoice.number': 'Invoice number', 'invoice.total': 'Invoice total', 'invoice.paid': 'Paid so far', 'invoice.balance': 'Balance still to pay',
  },
  blocks: ['badge', 'details'],
  defaults: {
    subject: '{{receipt.title}} {{receipt.number}} – {{hotel.name}}',
    body: `Dear {{guest.firstName}},\n\n{{receipt.intro}}\n\n{{badge}}\n\n{{details}}\n\n{{receipt.note}}\n\n${SIGNOFF}`,
  },
  build: ({ hotel, guest, stay, invoice, payment }) => {
    const fmt = moneyOf(hotel);
    const paid = invoice.balance <= 0;
    const method = howPaid(payment);
    const reference = payment.reference && payment.reference !== method ? payment.reference : '';
    const number = receiptNumber(payment);
    const purpose = payment.isDeposit ? 'Booking deposit' : 'Your stay';
    const note = payment.isDeposit ? depositPolicy(hotel) : paid ? 'Your stay is fully paid. We look forward to welcoming you.'
      : `The remaining ${fmt(invoice.balance)} is due by check-out. You can settle it at the front desk by card, mobile wallet, cash or bank transfer.`;
    return {
      vars: {
        ...commonVars({ hotel, guest }), ...stayVars(stay), 'receipt.number': number, 'receipt.title': payment.isDeposit ? 'Deposit received, receipt' : 'Receipt',
        'receipt.intro': payment.isDeposit ? 'Thank you. We have received your deposit and your booking is secured.' : 'Thank you. We have received your payment.', 'receipt.note': note,
        'payment.amount': fmt(payment.amount), 'payment.method': method, 'payment.reference': reference, 'payment.receivedAt': when(payment.paidAt), 'payment.purpose': purpose,
        'invoice.number': invoice.invoiceNumber, 'invoice.total': fmt(invoice.total), 'invoice.paid': fmt(invoice.amountPaid), 'invoice.balance': fmt(Math.max(invoice.balance, 0)),
      },
      blocks: {
        badge: badgeBlock(paid ? 'PAID IN FULL' : payment.isDeposit ? 'DEPOSIT RECEIVED' : 'PAYMENT RECEIVED', paid ? GREEN : BLUE),
        details: [
          infoTable([
            ['Receipt no.', `<strong style="font-family:monospace">${number}</strong>`], ['Received', when(payment.paidAt)], ['For', purpose], ['Paid with', esc(method)],
            ...(reference ? [['Reference', esc(reference)]] : []), ['Amount', `<strong>${fmt(payment.amount)}</strong>`],
          ]),
          infoTable(stayRows(stay, hotel)),
          infoTable([
            ['Invoice', `<span style="font-family:monospace">${esc(invoice.invoiceNumber)}</span>`], ['Invoice total', fmt(invoice.total)], ['Paid so far', fmt(invoice.amountPaid)],
            ['Balance to pay', `<strong style="color:${paid ? GREEN : '#dc2626'}">${fmt(Math.max(invoice.balance, 0))}</strong>`],
          ]),
        ].join(''),
      },
    };
  },
  sample: () => ({ stay: sampleStay(), invoice: sampleInvoice, payment: { ...samplePayment, paidAt: new Date().toISOString() } }),
};

const refundDestination = (refund) => {
  switch (refund.method) {
    case 'card': case 'wallet': return `It is going back to your ${howPaid(refund)}. Banks usually show it within 5 to 10 working days.`;
    case 'online': return 'We will return it to the same account or card you paid with. Please allow a few working days.';
    case 'bank_transfer': return 'It is being returned by bank transfer to the account you paid from.';
    case 'cash': return 'The cash is handed back to you at the hotel.';
    default: return 'We will return it the way you paid.';
  }
};

const refundNotice = {
  key: 'refund_notice', name: 'Refund notice', when: 'When a payment is refunded', accent: AMBER,
  tokens: {
    ...COMMON, ...STAY, 'refund.amount': 'Amount refunded', 'refund.date': 'Date and time of the refund', 'refund.method': 'Where it went back to',
    'refund.reason': 'Reason given by staff', 'refund.destination': 'How and when the money arrives', 'invoice.number': 'Invoice number', 'invoice.paid': 'Paid after the refund',
  },
  blocks: ['badge', 'details'],
  defaults: {
    subject: 'Refund of {{refund.amount}} – {{hotel.name}}',
    body: `Dear {{guest.firstName}},\n\nWe have refunded **{{refund.amount}}** on your booking {{reservation.id}}.\n\n{{badge}}\n\n{{details}}\n\n{{refund.destination}}\n\n${SIGNOFF}`,
  },
  build: ({ hotel, guest, stay, invoice, refund }) => {
    const fmt = moneyOf(hotel);
    const reason = String(refund.reference ?? '').replace(/^Refund:\s*/i, '');
    return {
      vars: {
        ...commonVars({ hotel, guest }), ...stayVars(stay), 'refund.amount': fmt(refund.amount), 'refund.date': when(refund.paidAt), 'refund.method': howPaid(refund),
        'refund.reason': reason, 'refund.destination': refundDestination(refund), 'invoice.number': invoice.invoiceNumber, 'invoice.paid': fmt(invoice.amountPaid),
      },
      blocks: {
        badge: badgeBlock('REFUND ISSUED', AMBER),
        details: infoTable([
          ['Refunded', `<strong>${fmt(refund.amount)}</strong>`], ['Date', when(refund.paidAt)], ['Back to', esc(howPaid(refund))],
          ...(reason ? [['Reason', esc(reason)]] : []), ['Invoice', `<span style="font-family:monospace">${esc(invoice.invoiceNumber)}</span>`], ['Paid after refund', fmt(invoice.amountPaid)],
        ]),
      },
    };
  },
  sample: () => ({ stay: sampleStay(), invoice: sampleInvoice, refund: { method: 'card', amount: 40, cardBrand: 'Visa', cardLast4: '4421', reference: 'Refund: noisy room', paidAt: new Date().toISOString() } }),
};

const cancellationNotice = {
  key: 'cancellation_notice', name: 'Cancellation notice', when: 'When a booking with a deposit is cancelled', accent: SLATE,
  tokens: { ...COMMON, ...STAY, 'deposit.outcome': 'What became of the deposit: refunded, kept under the policy, or returned online' },
  blocks: ['badge', 'details'],
  defaults: {
    subject: 'Booking {{reservation.id}} cancelled – {{hotel.name}}',
    body: `Dear {{guest.firstName}},\n\nYour booking **{{reservation.id}}** has been cancelled.\n\n{{badge}}\n\n{{details}}\n\n{{deposit.outcome}}\n\nIf this was not what you wanted, or you have a question about the deposit, please contact the hotel and we will help.\n\n${SIGNOFF}`,
  },
  build: ({ hotel, guest, stay, deposit }) => {
    const fmt = moneyOf(hotel);
    const lines = [];
    if (deposit.action === 'refunded') {
      lines.push(`Your deposit of **${fmt(deposit.amount)}** has been refunded to the way you paid it. Card refunds take 5 to 10 working days to appear on your statement.`);
      if (deposit.onlineRefundAmount) lines.push(`A further **${fmt(deposit.onlineRefundAmount)}**, which you paid online, will be returned to the account you paid from.`);
    } else if (deposit.action === 'online-refund-needed') {
      lines.push(`Your deposit of **${fmt(deposit.amount)}**, which you paid online, will be returned to the account you paid from. Please allow a few working days.`);
    } else if (deposit.action === 'forfeited') {
      lines.push(`Because the booking was cancelled less than ${hotel.depositRefundDays} days before arrival, your deposit of **${fmt(deposit.amount)}** is not refundable under the hotel's policy.`);
    }
    return {
      vars: { ...commonVars({ hotel, guest }), ...stayVars(stay), 'deposit.outcome': lines.join('\n\n') },
      blocks: { badge: badgeBlock('CANCELLED', SLATE), details: infoTable(stayRows(stay, hotel)) },
    };
  },
  sample: () => ({ stay: sampleStay(), deposit: { action: 'forfeited', amount: 120 } }),
};

// ─── Custom templates ─────────────────────────────────────────────────────────

/** Templates the hotel writes itself and staff send to a guest from a reservation. */
export const CUSTOM = {
  key: 'custom', name: 'Custom template', when: 'Sent by staff from a reservation', accent: BLUE,
  tokens: { ...COMMON, ...STAY }, blocks: ['details'],
  defaults: {
    subject: 'A message from {{hotel.name}}',
    body: `Dear {{guest.firstName}},\n\nWrite your message here.\n\n{{details}}\n\n${SIGNOFF}`,
  },
  build: ({ hotel, guest, stay }) => ({
    vars: { ...commonVars({ hotel, guest }), ...stayVars(stay) },
    blocks: { details: infoTable(stayRows(stay, hotel)) },
  }),
  sample: () => ({ stay: sampleStay() }),
};

// ─── Company statement ───────────────────────────────────────────────────────

const AGE_LABELS = { current: 'Current', d30: '1 to 30 days late', d60: '31 to 60 days late', d90: '61 to 90 days late', over90: 'Over 90 days late' };
const sampleAccount = { owed: 1240, overdue: 540, termsDays: 30, aging: { current: 700, d30: 340, d60: 200, d90: 0, over90: 0 }, invoices: [
  { invoiceNumber: 'INV-0101', reservationCode: 'R0031', balance: 340, daysOverdue: 12 },
  { invoiceNumber: 'INV-0107', reservationCode: 'R0040', balance: 700, daysOverdue: 0 },
] };

const companyStatement = {
  key: 'company_statement', name: 'Company statement', when: 'When staff email a company its statement of account', accent: TEAL,
  tokens: {
    ...COMMON, 'company.name': 'The company name', 'company.contact': 'Its billing contact, or the company name if none is set',
    'statement.date': 'The date the statement is as of', 'statement.owed': 'Total owed', 'statement.overdue': 'The part that is past its due date',
    'statement.terms': 'Payment terms, e.g. "30 days"',
  },
  blocks: ['summary', 'invoices', 'paymentInfo'],
  defaults: {
    subject: 'Statement of account as of {{statement.date}} – {{hotel.name}}',
    body: `Dear {{company.contact}},\n\nPlease find the statement of account for {{company.name}} attached. The total owed is **{{statement.owed}}**, of which {{statement.overdue}} is past its due date.\n\n{{summary}}\n\n{{invoices}}\n\n{{paymentInfo}}\n\n${SIGNOFF}`,
  },
  build: ({ hotel, company, account, asOf }) => {
    const fmt = moneyOf(hotel);
    return {
      vars: {
        ...commonVars({ hotel, guest: {} }), 'company.name': company.name, 'company.contact': company.billingContact || company.name,
        'statement.date': day(asOf), 'statement.owed': fmt(account.owed), 'statement.overdue': fmt(account.overdue), 'statement.terms': `${account.termsDays} days`,
      },
      blocks: {
        summary: infoTable(Object.entries(AGE_LABELS).map(([k, label]) => [label, fmt(account.aging[k])])),
        invoices: account.invoices.length ? infoTable(account.invoices.map((i) => [
          `<span style="font-family:monospace">${esc(i.invoiceNumber)}</span>${i.reservationCode ? ` · ${esc(i.reservationCode)}` : ''}`,
          `${fmt(i.balance)}${i.daysOverdue > 0 ? ` <span style="color:#dc2626">(${i.daysOverdue} days late)</span>` : ''}`,
        ])) : '',
        paymentInfo: bankBlock(hotel, 'your invoice numbers'),
      },
    };
  },
  sample: () => ({ company: { name: 'Axiata Group', billingContact: 'Daniel Teo' }, account: sampleAccount, asOf: new Date().toISOString() }),
};

export const EVENTS = Object.fromEntries([
  bookingConfirmation, checkIn, checkOut, invoiceEmail, companyStatement, payLink, payLinkReminder, paymentReceipt, refundNotice, cancellationNotice,
].map((e) => [e.key, e]));

export const isCustomKey = (key) => /^custom-[a-z0-9]{8}$/.test(String(key ?? ''));
export const eventFor = (key) => EVENTS[key] ?? (isCustomKey(key) ? CUSTOM : null);
export const allowedTokens = (def) => [...Object.keys(def.tokens), ...def.blocks];

export const sampleContext = (def, hotel) => ({ hotel, guest: sampleGuest, ...def.sample() });

export const renderEvent = (def, ctx, template = def.defaults) =>
  renderTemplate({ template: template ?? def.defaults, ...def.build(ctx), hotel: ctx.hotel, accent: def.accent });
