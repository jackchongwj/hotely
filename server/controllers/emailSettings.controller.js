import { eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { guests, hotelSettings, reservations, roomDetails } from '../db/schema.js';
import { emailStatus, isUndeliverable, send, sendTestEmail } from '../services/email.service.js';
import { composeEmail, createCustomTemplate, customStarter, listTemplates, previewTemplate, removeTemplate, saveTemplate, TemplateError } from '../services/emailTemplates.service.js';
import { getHotel } from '../emails/hotel.js';
import { isCustomKey } from '../emails/events.js';
import { reminderHours } from '../services/paymentLinks.service.js';

const db = getDb();
const ADDRESS = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

const statusFor = async () => {
  const hotel = await getHotel();
  const senderName = hotel.emailSenderName ?? '', senderAddress = hotel.emailSenderAddress ?? '';
  return {
    ...emailStatus({ senderName, senderAddress }),
    sender: { name: senderName, address: senderAddress },
    reminderHours: reminderHours(),
    timeZone: process.env.HOTEL_TIMEZONE || 'Asia/Kuala_Lumpur',
  };
};

const fail = (res, error) => {
  if (error instanceof TemplateError) return res.status(error.status).json({ message: error.message });
  console.error('[email-templates]', error);
  res.status(500).json({ message: 'Something went wrong with the email templates.' });
};

export const getEmailSettings = async (_req, res) => {
  try { res.json(await statusFor()); } catch (error) { fail(res, error); }
};

export const updateEmailSender = async (req, res) => {
  const name = String(req.body?.name ?? '').trim();
  const address = String(req.body?.address ?? '').trim();
  if (name.length > 80) return res.status(400).json({ message: 'The sender name can be at most 80 characters.' });
  if (/[<>",;\r\n]/.test(name)) return res.status(400).json({ message: 'The sender name cannot contain < > " , ; or line breaks.' });
  if (address) {
    if (!ADDRESS.test(address)) return res.status(400).json({ message: 'Enter a valid sender email address.' });
    if (isUndeliverable(address)) return res.status(400).json({ message: 'That address cannot receive mail. Use your hotel\'s real business address.' });
  }
  if (!address && name) return res.status(400).json({ message: 'Enter the sender address too, or clear the name.' });
  try {
    const [existing] = await db.select({ id: hotelSettings.id }).from(hotelSettings).limit(1);
    if (!existing) return res.status(404).json({ message: 'Hotel settings have not been created yet.' });
    await db.update(hotelSettings).set({ emailSenderName: name, emailSenderAddress: address }).where(eq(hotelSettings.id, existing.id));
    res.json(await statusFor());
  } catch (error) { fail(res, error); }
};

export const sendTestMessage = async (req, res) => {
  const to = String(req.body?.to ?? '').trim();
  const status = await statusFor();
  if (!status.connected) return res.status(400).json({ message: 'Email is not connected yet. Finish the setup above first.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return res.status(400).json({ message: 'Enter a valid email address.' });
  if (isUndeliverable(to)) return res.status(400).json({ message: 'That address cannot receive mail. Use a real one.' });
  try {
    await sendTestEmail(to);
    res.json({ message: `Test email sent to ${to}.` });
  } catch (error) {
    res.status(502).json({ message: `The email service did not accept the message: ${error.message}` });
  }
};

// ─── Templates ────────────────────────────────────────────────────────────────

export const getTemplates = async (_req, res) => {
  try { res.json({ templates: await listTemplates(), starter: customStarter() }); } catch (error) { fail(res, error); }
};

/** What staff may pick when emailing a guest from a reservation: custom templates that are switched on. */
export const getSendableTemplates = async (_req, res) => {
  try {
    const templates = (await listTemplates()).filter((t) => t.kind === 'custom' && t.enabled).map(({ key, name, subject }) => ({ key, name, subject }));
    res.json({ templates });
  } catch (error) { fail(res, error); }
};

export const addTemplate = async (req, res) => {
  try {
    const template = await createCustomTemplate(req.body ?? {}, req.user?.id);
    res.status(201).json({ template });
  } catch (error) { fail(res, error); }
};

export const editTemplate = async (req, res) => {
  try {
    const template = await saveTemplate(req.params.key, req.body ?? {}, req.user?.id);
    res.json({ template });
  } catch (error) { fail(res, error); }
};

export const deleteTemplate = async (req, res) => {
  try {
    const result = await removeTemplate(req.params.key);
    res.json(result);
  } catch (error) { fail(res, error); }
};

export const previewEmailTemplate = async (req, res) => {
  try { res.json(await previewTemplate(req.params.key, req.body ?? {})); } catch (error) { fail(res, error); }
};

/** Staff send a custom template to the guest of a reservation. */
export const sendReservationEmail = async (req, res) => {
  const key = String(req.body?.templateKey ?? '');
  if (!isCustomKey(key)) return res.status(400).json({ message: 'Choose one of your own email templates. The built-in emails are sent automatically.' });
  try {
    const [row] = await db.select({ reservation: reservations, guest: guests, roomType: roomDetails.name })
      .from(reservations).innerJoin(guests, eq(reservations.customerId, guests.id)).leftJoin(roomDetails, eq(reservations.roomTypeId, roomDetails.id))
      .where(eq(reservations.id, req.params.id));
    if (!row) return res.status(404).json({ message: 'Reservation not found.' });
    const known = (await listTemplates()).find((t) => t.key === key);
    if (!known) return res.status(404).json({ message: 'That email template does not exist.' });
    if (!known.enabled) return res.status(400).json({ message: 'That email template is switched off.' });
    if (!row.guest.email) return res.status(400).json({ message: 'This guest has no email address.' });
    if (isUndeliverable(row.guest.email)) return res.status(400).json({ message: `${row.guest.email} cannot receive mail. Update the guest's email address first.` });
    if (!(await statusFor()).connected) return res.status(400).json({ message: 'Email is not connected yet. See Hotel Settings → Email Confirmations.' });
    const r = row.reservation;
    const mail = await composeEmail(key, {
      guest: row.guest,
      stay: { reservationId: r.reservationId, roomType: row.roomType, arrivalDate: r.arrivalDate, departureDate: r.departureDate, daysOfStay: r.daysOfStay, numAdults: r.numAdults },
    });
    await send({ to: row.guest.email, ...mail });
    res.json({ message: `Sent "${known.name}" to ${row.guest.email}.` });
  } catch (error) {
    res.status(error instanceof TemplateError ? error.status : 502).json({ message: error.message });
  }
};

