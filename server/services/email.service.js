import { Resend } from 'resend';
import nodemailer from 'nodemailer';
import { esc, toText, baseLayout, greeting, infoTable, badge, divider, signOff } from '../emails/layout.js';
import { getHotel } from '../emails/hotel.js';
import { composeEmail } from './emailTemplates.service.js';

// ─── Transport selection ──────────────────────────────────────────────────────
// Priority: Resend (if RESEND_API_KEY set) → nodemailer SMTP → skip

const getResend = () =>
  process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

const getNodemailer = () => {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS } = process.env;
  if (!SMTP_HOST || !SMTP_USER) return null;
  return nodemailer.createTransport({
    host: SMTP_HOST,
    port: parseInt(SMTP_PORT ?? '587'),
    secure: SMTP_PORT === '465',
    auth: { user: SMTP_USER, pass: SMTP_PASS },
  });
};

const fromAddress = () =>
  process.env.FROM_EMAIL || process.env.SMTP_FROM || process.env.SMTP_USER || 'noreply@hotel.local';

/** "Name <address>" as set in Hotel Settings, otherwise the server's FROM_EMAIL. */
export const formatSender = (name, address) => (name?.trim() ? `${name.trim()} <${address.trim()}>` : address.trim());
const senderFor = async () => {
  const hotel = await getHotel();
  return hotel.emailSenderAddress?.trim() ? formatSender(hotel.emailSenderName, hotel.emailSenderAddress) : fromAddress();
};

/** Reserved example/test domains: the seed data and tests use them, and mailing them only earns bounces. */
export const isUndeliverable = (address) => /@(example\.(com|org|net)|localhost|[^@]*\.(test|invalid|localhost))$/i.test(String(address ?? '').trim());

export const send = async ({ to, subject, html, text = toText(html), attachments = [] }) => {
  if (isUndeliverable(to)) { console.log(`[email] "${subject}" not sent to ${to}: a reserved example address.`); return; }
  try {
    const resend = getResend();
    if (resend) {
      // Resend reports a rejected message (unverified domain, bad key) in `error` instead of throwing.
      const { error } = await resend.emails.send({
        from: await senderFor(),
        to,
        subject,
        html,
        text,
        attachments: attachments.map(a => ({
          filename: a.filename,
          content:  a.content,   // Buffer or base64
          contentType: a.contentType,
        })),
      });
      if (error) throw new Error(error.message ?? error.name ?? 'rejected by Resend');
      return;
    }
    const smtp = getNodemailer();
    if (smtp) {
      await smtp.sendMail({ from: await senderFor(), to, subject, html, text, attachments });
      return;
    }
    console.warn('[email] No transport configured — set RESEND_API_KEY or SMTP_HOST.');
  } catch (err) {
    console.error(`[email] "${subject}" to ${to} was not sent: ${err.message}`);
    err.logged = true;
    throw err;
  }
};

export { esc, toText, baseLayout, greeting, infoTable, badge, divider, signOff };
export { getHotel };

// ─── Stay and invoice emails ──────────────────────────────────────────────────
// The wording of each lives in the email templates (emails/events.js has the defaults).

/** Runs in the background after the staff action has succeeded, so a failure is logged, never thrown. */
export const deliver = async (label, build) => {
  try {
    const mail = await build();
    if (mail) await send(mail);
  } catch (err) {
    if (!err.logged) console.error(`[email] ${label} not sent: ${err.message}`);
  }
};

const mailTo = async (guest, key, ctx) => {
  if (!guest?.email) return null;
  const mail = await composeEmail(key, { guest, ...ctx });
  return mail && { to: guest.email, ...mail };
};

const stayFrom = (reservation, roomType) => ({
  reservationId: reservation.reservationId, roomType, arrivalDate: reservation.arrivalDate, departureDate: reservation.departureDate,
  daysOfStay: reservation.daysOfStay, numAdults: reservation.numAdults,
});

export const sendBookingConfirmation = (guest, reservation, roomTypeName) =>
  deliver('Booking confirmation', () => mailTo(guest, 'booking_confirmation', { stay: stayFrom(reservation, roomTypeName) }));

export const sendCheckInConfirmation = (guest, reservation, roomNumber) =>
  deliver('Check-in welcome', () => mailTo(guest, 'check_in', { stay: stayFrom(reservation), roomNumber }));

export const sendCheckOutSummary = (guest, reservation) =>
  deliver('Check-out summary', () => mailTo(guest, 'check_out', { stay: stayFrom(reservation), total: reservation.totalPrice ?? null }));

/** Unlike the background emails, staff pressed Send, so a problem is reported to them rather than hidden. */
export const sendInvoiceEmail = async (guest, invoice, pdfBuffer) => {
  if (!guest?.email) throw new Error('Guest has no email address');
  if (!emailStatus().connected) throw new Error('Email is not connected yet. See Hotel Settings → Email Confirmations.');
  const res = typeof invoice.reservationId === 'object' ? invoice.reservationId : null;
  const mail = await mailTo(guest, 'invoice', { invoice, reservationCode: res?.reservationId });
  if (!mail) throw new Error('The invoice email is switched off in Hotel Settings → Email Confirmations.');
  await send({ ...mail, attachments: pdfBuffer ? [{ filename: `${invoice.invoiceNumber}.pdf`, content: pdfBuffer, contentType: 'application/pdf' }] : [] });
};

/** A company's statement of account, to its billing email. Staff pressed Send, so a problem is reported to them. */
export const sendStatementEmail = async (company, statement, pdfBuffer) => {
  if (!company.billingEmail) throw new Error(`${company.name} has no billing email`);
  if (!emailStatus().connected) throw new Error('Email is not connected yet. See Hotel Settings → Email Confirmations.');
  const mail = await mailTo({ email: company.billingEmail }, 'company_statement', { company, account: statement.account, asOf: statement.asOf });
  if (!mail) throw new Error('The statement email is switched off in Hotel Settings → Email Confirmations.');
  await send({ ...mail, attachments: pdfBuffer ? [{ filename: `Statement-${company.name.replace(/[^\w]+/g, '-')}-${statement.asOf}.pdf`, content: pdfBuffer, contentType: 'application/pdf' }] : [] });
};

// ─── Status and test message, for Hotel Settings ─────────────────────────────

/** What is connected and what is still missing. Reads only whether keys are set, never their values. */
export const emailStatus = ({ senderName = '', senderAddress = '' } = {}) => {
  const resend = Boolean(process.env.RESEND_API_KEY);
  const smtp = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER);
  const provider = resend ? 'resend' : smtp ? 'smtp' : null;
  const hasSender = Boolean(senderAddress.trim() || process.env.FROM_EMAIL || process.env.SMTP_FROM || (provider === 'smtp' && process.env.SMTP_USER));
  const missing = [];
  if (!provider) missing.push('RESEND_API_KEY (or SMTP_HOST and SMTP_USER)');
  else if (!hasSender) missing.push('FROM_EMAIL');
  return { connected: missing.length === 0, provider, from: hasSender ? (senderAddress.trim() ? formatSender(senderName, senderAddress) : fromAddress()) : null, missing };
};

/** Sends a short message so an administrator can see the sender address and delivery working. Throws if it fails. */
export const sendTestEmail = async (to) => {
  const hotel = await getHotel();
  const { from } = emailStatus({ senderName: hotel.emailSenderName ?? '', senderAddress: hotel.emailSenderAddress ?? '' });
  await send({
    to,
    subject: `Test email from ${hotel.name || 'your hotel'}`,
    html: baseLayout({
      hotelName: esc(hotel.name), address: esc(hotel.address),
      body: `
        <p style="margin:0 0 16px;font-size:15px;color:#374151">This is a test message from your hotel system.</p>
        <p style="margin:0 0 16px;font-size:15px;color:#374151">If you can read it, guest emails are being sent from <strong>${esc(from)}</strong> and delivered.</p>
        ${signOff(esc(hotel.name || 'Hotel Team'))}`,
    }),
  });
};
