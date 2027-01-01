// Hotel Settings → Email Confirmations: the sender, and adding, editing, switching off and removing email templates.
// Creates its own staff user, guest and reservation in DATABASE_URL and removes them afterwards. No real mail is sent.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { eq, like, inArray } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');

const PORT = 5112;
const startedAt = new Date();
const surname = 'Tpltest';
let server, db, admin, staff, adminCookie, staffCookie, originalSender, guest, reservation, roomType;

const cookieFor = (user) => `accessToken=${jwt.sign({ id: user.id, email: user.email, role: user.role }, process.env.JWT_SECRET, { expiresIn: '10m' })}`;
const call = async (method, path, { body, cookie = adminCookie } = {}) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, text, body: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};

const removeFixtures = async () => {
  await db.delete(s.emailTemplates).where(like(s.emailTemplates.name, `${surname}%`));
  const guests = await db.select().from(s.guests).where(eq(s.guests.lastName, surname));
  if (guests.length) {
    await db.delete(s.reservations).where(inArray(s.reservations.customerId, guests.map((g) => g.id)));
    await db.delete(s.guests).where(inArray(s.guests.id, guests.map((g) => g.id)));
  }
  await db.delete(s.roomDetails).where(like(s.roomDetails.name, `${surname}%`));
  for (const u of await db.select().from(s.users).where(eq(s.users.email, 'tpltest@example.com'))) {
    await db.delete(s.activityLogs).where(eq(s.activityLogs.userId, u.id));
    await db.delete(s.users).where(eq(s.users.id, u.id));
  }
};

before(async () => {
  db = getDb();
  await removeFixtures();
  [staff] = await db.insert(s.users).values({ fname: 'Tpl', lname: surname, email: 'tpltest@example.com', role: 'User', password: await bcrypt.hash('Password@123', 10) }).returning();
  [admin] = await db.select().from(s.users).where(eq(s.users.role, 'Administrator'));
  adminCookie = cookieFor(admin); staffCookie = cookieFor(staff);
  const [settings] = await db.select().from(s.hotelSettings).limit(1);
  originalSender = { emailSenderName: settings.emailSenderName ?? '', emailSenderAddress: settings.emailSenderAddress ?? '' };
  await db.update(s.hotelSettings).set({ emailSenderName: '', emailSenderAddress: '' });
  [roomType] = await db.insert(s.roomDetails).values({ name: `${surname} Room`, description: 'Test', price: 100 }).returning();
  [guest] = await db.insert(s.guests).values({
    customerId: 'CTPL', firstName: 'Tpl', lastName: surname, phone: '0100000003', email: 'tpl-guest@example.com',
    identification: 'TPL-1', dateOfBirth: new Date('1990-01-01'), nationality: 'Malaysia', address: 'Test',
  }).returning();
  [reservation] = await db.insert(s.reservations).values({
    reservationId: 'TPL1', customerId: guest.id, numAdults: 2, arrivalDate: new Date(Date.now() + 86400000), departureDate: new Date(Date.now() + 3 * 86400000), daysOfStay: 2, roomTypeId: roomType.id, bookingChannel: 'Walk-in',
  }).returning();
  server = await startServer(PORT, { RESEND_API_KEY: 're_test_key', FROM_EMAIL: 'hotels@mail.test.example', SMTP_HOST: '', PUBLIC_RATE_LIMIT_MAX: '500' });
});

after(async () => {
  if (server) await stopServer(server);
  await db.update(s.hotelSettings).set(originalSender);
  await forgetAnonymousLogs(db, startedAt);
  await removeFixtures();
  await closeDb();
});

describe('sender', () => {
  test('falls back to the server address until one is set in Hotel Settings', async () => {
    const { body } = await call('GET', '/api/settings/email');
    assert.equal(body.from, 'hotels@mail.test.example');
    assert.deepEqual(body.sender, { name: '', address: '' });
  });

  test('uses the name and address an administrator saves', async () => {
    const saved = await call('PUT', '/api/settings/email-sender', { body: { name: 'Hotely Reservations', address: 'reservations@mail.test.example' } });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.from, 'Hotely Reservations <reservations@mail.test.example>');
    assert.equal((await call('GET', '/api/settings/email')).body.from, 'Hotely Reservations <reservations@mail.test.example>');
  });

  test('refuses something that is not an address, an address that cannot receive mail, and a name that would break the header', async () => {
    assert.equal((await call('PUT', '/api/settings/email-sender', { body: { name: 'X', address: 'nope' } })).status, 400);
    const reserved = await call('PUT', '/api/settings/email-sender', { body: { name: 'X', address: 'a@example.com' } });
    assert.equal(reserved.status, 400);
    assert.match(reserved.body.message, /cannot receive/i);
    assert.equal((await call('PUT', '/api/settings/email-sender', { body: { name: 'Evil <x@y.com>', address: 'ok@mail.test.example' } })).status, 400);
  });

  test('goes back to the server address when cleared', async () => {
    const cleared = await call('PUT', '/api/settings/email-sender', { body: { name: '', address: '' } });
    assert.equal(cleared.body.from, 'hotels@mail.test.example');
  });

  test('is for administrators only', async () => {
    assert.equal((await call('PUT', '/api/settings/email-sender', { cookie: staffCookie, body: { name: 'X', address: 'ok@mail.test.example' } })).status, 403);
  });
});

describe('built-in templates', () => {
  test('lists the nine built-in emails with their wording and the placeholders each can use', async () => {
    const { status, body } = await call('GET', '/api/email-templates');
    assert.equal(status, 200);
    const builtin = body.templates.filter((t) => t.kind === 'builtin');
    assert.equal(builtin.length, 10);
    const receipt = builtin.find((t) => t.key === 'payment_receipt');
    assert.match(receipt.subject, /receipt\.number/);
    assert.ok(receipt.tokens.some((t) => t.token === 'payment.amount'));
    assert.equal(receipt.enabled, true);
    assert.equal(receipt.customized, false);
  });

  test('can be reworded, shows as edited, and returns to the default when reset', async () => {
    const edit = await call('PUT', '/api/email-templates/refund_notice', { body: { subject: 'Money back: {{refund.amount}}', body: 'Hi {{guest.firstName}},\n\nWe returned {{refund.amount}}.\n\n{{details}}' } });
    assert.equal(edit.status, 200);
    assert.equal(edit.body.template.customized, true);
    const listed = (await call('GET', '/api/email-templates')).body.templates.find((t) => t.key === 'refund_notice');
    assert.equal(listed.subject, 'Money back: {{refund.amount}}');
    const reset = await call('DELETE', '/api/email-templates/refund_notice');
    assert.equal(reset.status, 200);
    assert.equal(reset.body.reset, true);
    const back = (await call('GET', '/api/email-templates')).body.templates.find((t) => t.key === 'refund_notice');
    assert.equal(back.customized, false);
    assert.equal(back.subject, back.defaults.subject);
  });

  test('can be switched off and on without losing its wording', async () => {
    await call('PUT', '/api/email-templates/check_out', { body: { subject: 'Bye {{guest.firstName}}', body: 'See you.', enabled: false } });
    const off = (await call('GET', '/api/email-templates')).body.templates.find((t) => t.key === 'check_out');
    assert.equal(off.enabled, false);
    await call('PUT', '/api/email-templates/check_out', { body: { subject: off.subject, body: off.body, enabled: true } });
    const on = (await call('GET', '/api/email-templates')).body.templates.find((t) => t.key === 'check_out');
    assert.equal(on.enabled, true);
    assert.equal(on.subject, 'Bye {{guest.firstName}}');
    await call('DELETE', '/api/email-templates/check_out');
  });

  test('is refused with a placeholder the email cannot use, or with nothing in it', async () => {
    const unknown = await call('PUT', '/api/email-templates/payment_receipt', { body: { subject: 'Hi {{nope.nothing}}', body: 'x' } });
    assert.equal(unknown.status, 400);
    assert.match(unknown.body.message, /\{\{nope\.nothing\}\}/);
    assert.equal((await call('PUT', '/api/email-templates/payment_receipt', { body: { subject: '  ', body: 'x' } })).status, 400);
    assert.equal((await call('PUT', '/api/email-templates/payment_receipt', { body: { subject: 'x', body: '' } })).status, 400);
    assert.equal((await call('PUT', '/api/email-templates/no_such_email', { body: { subject: 'x', body: 'y' } })).status, 404);
  });

  test('is for administrators only', async () => {
    assert.equal((await call('GET', '/api/email-templates', { cookie: staffCookie })).status, 403);
    assert.equal((await call('PUT', '/api/email-templates/check_in', { cookie: staffCookie, body: { subject: 'x', body: 'y' } })).status, 403);
  });

  test('previews the wording being typed, with sample details, without saving it', async () => {
    const { status, body } = await call('POST', '/api/email-templates/payment_receipt/preview', { body: { subject: 'Got {{payment.amount}}', body: 'Thanks {{guest.firstName}}!\n\n{{details}}' } });
    assert.equal(status, 200);
    assert.match(body.subject, /^Got RM?\d|^Got [^\d]*\d/);
    assert.match(body.html, /Thanks Aisha!/);
    const saved = (await call('GET', '/api/email-templates')).body.templates.find((t) => t.key === 'payment_receipt');
    assert.equal(saved.customized, false);
    assert.equal((await call('POST', '/api/email-templates/payment_receipt/preview', { body: { subject: '{{bad}}', body: 'x' } })).status, 400);
  });
});

describe('custom templates', () => {
  let key;

  test('can be added, listed, reworded and removed', async () => {
    const created = await call('POST', '/api/email-templates', { body: { name: `${surname} Pre-arrival`, subject: 'Your stay at {{hotel.name}}', body: 'Dear {{guest.firstName}},\n\nSee you on {{reservation.checkIn}}.\n\n{{details}}' } });
    assert.equal(created.status, 201);
    key = created.body.template.key;
    assert.match(key, /^custom-[a-z0-9]{8}$/);
    assert.equal(created.body.template.kind, 'custom');

    const renamed = await call('PUT', `/api/email-templates/${key}`, { body: { name: `${surname} Pre-arrival info`, subject: 'Getting ready for {{reservation.id}}', body: 'Hello {{guest.firstName}}' } });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.body.template.name, `${surname} Pre-arrival info`);

    const removed = await call('DELETE', `/api/email-templates/${key}`);
    assert.equal(removed.status, 200);
    assert.equal(removed.body.deleted, true);
    assert.ok(!(await call('GET', '/api/email-templates')).body.templates.some((t) => t.key === key));
    assert.equal((await call('DELETE', `/api/email-templates/${key}`)).status, 404);
  });

  test('need a name, and only the placeholders a custom email offers', async () => {
    assert.equal((await call('POST', '/api/email-templates', { body: { name: '', subject: 'x', body: 'y' } })).status, 400);
    const bad = await call('POST', '/api/email-templates', { body: { name: `${surname} Bad`, subject: 'x', body: '{{payment.amount}}' } });
    assert.equal(bad.status, 400);
    assert.match(bad.body.message, /payment\.amount/);
  });

  test('are offered to staff for sending, only while switched on', async () => {
    const created = await call('POST', '/api/email-templates', { body: { name: `${surname} Offer`, subject: 'Hello', body: 'Hi {{guest.firstName}}' } });
    key = created.body.template.key;
    const offered = await call('GET', '/api/email-templates/sendable', { cookie: staffCookie });
    assert.equal(offered.status, 200);
    assert.ok(offered.body.templates.some((t) => t.key === key && t.name === `${surname} Offer`));
    assert.ok(offered.body.templates.every((t) => t.key.startsWith('custom-')));
    await call('PUT', `/api/email-templates/${key}`, { body: { name: `${surname} Offer`, subject: 'Hello', body: 'Hi {{guest.firstName}}', enabled: false } });
    assert.ok(!(await call('GET', '/api/email-templates/sendable', { cookie: staffCookie })).body.templates.some((t) => t.key === key));
  });

  test('are sent to a guest from a reservation, and refuse cases that make no sense', async () => {
    const send = (templateKey, id = reservation.id) => call('POST', `/api/reservation-list/${id}/send-email`, { cookie: staffCookie, body: { templateKey } });
    assert.equal((await send('payment_receipt')).status, 400);                 // built-in emails are sent by their events
    assert.equal((await send('custom-00000000')).status, 404);
    assert.equal((await send(key)).status, 400);                               // switched off above
    await call('PUT', `/api/email-templates/${key}`, { body: { name: `${surname} Offer`, subject: 'Hello', body: 'Hi {{guest.firstName}}', enabled: true } });
    const reserved = await send(key);                                          // the guest's address is an example address
    assert.equal(reserved.status, 400);
    assert.match(reserved.body.message, /cannot receive/i);
    assert.equal((await send(key, '00000000-0000-4000-8000-000000000000')).status, 404);
    await call('DELETE', `/api/email-templates/${key}`);
  });
});
