import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { eq, like, inArray } from 'drizzle-orm';
import '../test/server.js'; // loads server/.env
import { getDb, closeDb } from '../db/client.js';
import * as s from '../db/schema.js';
import { sendDueReminders } from '../services/paymentLinks.service.js';
import { renderPayLink } from '../services/paymentEmails.js';

// Reminders go through an injected sender here, so nothing is ever mailed; the .env mail keys are blanked as a second guard.
process.env.RESEND_API_KEY = '';
process.env.SMTP_HOST = '';

const HOUR = 3600000;
const now = new Date();
const inHours = (h) => new Date(now.getTime() + h * HOUR);
const surname = 'Remtest';
let db, guest, roomType, n = 0;

const cleanup = async () => {
  const [g] = await db.select().from(s.guests).where(eq(s.guests.lastName, surname));
  if (g) {
    const stays = await db.select().from(s.reservations).where(eq(s.reservations.customerId, g.id));
    if (stays.length) await db.delete(s.invoices).where(inArray(s.invoices.reservationId, stays.map((r) => r.id)));
    await db.delete(s.reservations).where(eq(s.reservations.customerId, g.id));
    await db.delete(s.guests).where(eq(s.guests.id, g.id));
  }
  await db.delete(s.roomDetails).where(like(s.roomDetails.name, `${surname}%`));
};

// An invoice with RM300 still to pay and a pay link for `amount`, created `age` hours ago and expiring in `expires` hours.
const linkFor = async ({ amount = 100, age = 5, expires = 10, status = 'pending', sentTo = 'rem-guest@example.com', invoice: inv = {} } = {}) => {
  n += 1;
  const [reservation] = await db.insert(s.reservations).values({
    reservationId: `REM${n}`, customerId: guest.id, numAdults: 2, arrivalDate: inHours(48), departureDate: inHours(96), daysOfStay: 2,
    roomTypeId: roomType.id, bookingChannel: 'Online',
  }).returning();
  const [invoice] = await db.insert(s.invoices).values({
    invoiceNumber: `REM-${n}-${Date.now()}`, reservationId: reservation.id, guestId: guest.id, subtotal: 300, total: 300, balance: 300, status: 'draft', ...inv,
  }).returning();
  const [link] = await db.insert(s.paymentLinks).values({
    token: `rem-token-${n}-${Date.now()}`, invoiceId: invoice.id, amount, isDeposit: true, status, sentTo,
    createdAt: inHours(-age), expiresAt: inHours(expires),
  }).returning();
  return { link, invoice };
};

const run = async (extra = {}) => {
  const sent = [];
  const result = await sendDueReminders({ now, windowHours: 24, notify: async (g, invoice, link, url) => { sent.push({ g, invoice, link, url }); }, ...extra });
  return { ...result, sent };
};

before(async () => {
  db = getDb();
  await cleanup();
  [guest] = await db.insert(s.guests).values({
    customerId: 'CREM', firstName: 'Rem', lastName: surname, phone: '0100000002', email: 'rem-guest@example.com',
    identification: 'REM-1', dateOfBirth: new Date('1990-01-01'), nationality: 'Malaysia', address: 'Test',
  }).returning();
  [roomType] = await db.insert(s.roomDetails).values({ name: `${surname} Room`, description: 'Test', price: 100 }).returning();
});
after(async () => { await cleanup(); await closeDb(); });

describe('pay link reminders', () => {
  beforeEach(async () => {
    // Only the links this test creates may be considered; earlier tests' links are marked as already reminded.
    await db.update(s.paymentLinks).set({ remindedAt: now }).where(inArray(s.paymentLinks.invoiceId,
      (await db.select({ id: s.invoices.id }).from(s.invoices).where(like(s.invoices.invoiceNumber, 'REM-%'))).map((r) => r.id)));
  });

  it('reminds the guest of an unpaid link that expires within the window, to the address it was sent to', async () => {
    const { link } = await linkFor({ sentTo: 'someone-else@example.com' });
    const { sent } = await run();
    const mine = sent.filter((x) => x.link.id === link.id);
    assert.equal(mine.length, 1);
    assert.equal(mine[0].g.email, 'someone-else@example.com');
    assert.match(mine[0].url, new RegExp(`/pay/${link.token}$`));
  });

  it('reminds only once', async () => {
    const { link } = await linkFor();
    await run();
    const again = await run();
    assert.equal(again.sent.filter((x) => x.link.id === link.id).length, 0);
    const [row] = await db.select().from(s.paymentLinks).where(eq(s.paymentLinks.id, link.id));
    assert.ok(row.remindedAt);
  });

  it('leaves alone a link with a long time left, one already expired, and one that was never emailed', async () => {
    const far = await linkFor({ expires: 60 });
    const expired = await linkFor({ expires: -2 });
    const silent = await linkFor({ sentTo: null });
    const { sent } = await run();
    const ids = sent.map((x) => x.link.id);
    for (const { link } of [far, expired, silent]) assert.ok(!ids.includes(link.id));
  });

  it('does not nag about a link that has only just been sent', async () => {
    const { link } = await linkFor({ age: 0.2, expires: 12 });
    const { sent } = await run();
    assert.ok(!sent.some((x) => x.link.id === link.id));
  });

  it('skips links that were paid or cancelled, and links whose invoice is settled, void, or owes less than the link asks', async () => {
    const paid = await linkFor({ status: 'paid' });
    const cancelled = await linkFor({ status: 'cancelled' });
    const settled = await linkFor({ invoice: { balance: 0, status: 'paid' } });
    const voided = await linkFor({ invoice: { status: 'void' } });
    const smaller = await linkFor({ amount: 200, invoice: { balance: 50 } });
    const { sent } = await run();
    const ids = sent.map((x) => x.link.id);
    for (const { link } of [paid, cancelled, settled, voided, smaller]) assert.ok(!ids.includes(link.id));
  });

  it('does nothing when reminders are switched off', async () => {
    const { link } = await linkFor();
    const { sent } = await run({ windowHours: 0 });
    assert.ok(!sent.some((x) => x.link.id === link.id));
  });
});

describe('reminder wording', () => {
  const hotel = { name: 'Hotely', currencySymbol: 'RM', depositRefundDays: 7 };
  const stay = { reservationId: 'R0042', roomType: 'Deluxe', arrivalDate: '2027-02-10T00:00:00Z', departureDate: '2027-02-12T00:00:00Z', daysOfStay: 2 };
  const link = { amount: 120, isDeposit: true, expiresAt: '2027-01-08T10:00:00Z' };

  it('says it is a reminder and when the link stops working', () => {
    const { subject, html } = renderPayLink({ hotel, guest: { firstName: 'Aisha' }, stay, invoice: { invoiceNumber: 'INV-1' }, link, url: 'https://x.example/pay/t', reminder: true });
    assert.match(subject, /^Reminder: pay your deposit of RM120\.00 by 8 Jan 2027, 6:00 pm/);
    assert.match(html, /expires on <strong>8 Jan 2027, 6:00 pm/);
    assert.match(html, /RM120\.00/);
  });
});
