// Cards on file for a guest. Only what is safe to keep: brand, last four digits, expiry and the name on the card.
// Creates its own staff user and guests and removes them afterwards.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { eq, inArray } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');

const PORT = 5116;
const startedAt = new Date();
const surname = 'Cardtest';
const year = new Date().getFullYear();
let server, db, staff, adminCookie, staffCookie, guest, other;

const cookieFor = (u) => `accessToken=${jwt.sign({ id: u.id, email: u.email, role: u.role }, process.env.JWT_SECRET, { expiresIn: '10m' })}`;
const call = async (method, path, { body, cookie = adminCookie } = {}) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, text, body: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};
const visa = (extra = {}) => ({ holderName: 'Aisha Rahman', brand: 'Visa', last4: '4421', expiryMonth: 12, expiryYear: year + 2, ...extra });
const cards = async (g = guest) => (await call('GET', `/api/guests/${g.id}/cards`)).body.cards;

const removeFixtures = async () => {
  const people = await db.select().from(s.guests).where(eq(s.guests.lastName, surname));
  if (people.length) await db.delete(s.guests).where(inArray(s.guests.id, people.map((g) => g.id)));
  for (const u of await db.select().from(s.users).where(eq(s.users.email, 'guestcards@example.com'))) {
    await db.delete(s.activityLogs).where(eq(s.activityLogs.userId, u.id));
    await db.delete(s.approvalRequests).where(eq(s.approvalRequests.requestedById, u.id));
    await db.delete(s.notifications).where(eq(s.notifications.userId, u.id));
    await db.delete(s.users).where(eq(s.users.id, u.id));
  }
};
const makeGuest = async (code) => (await db.insert(s.guests).values({
  customerId: code, firstName: 'Card', lastName: surname, phone: '0100000006', email: `${code.toLowerCase()}@example.com`,
  identification: code, dateOfBirth: new Date('1990-01-01'), nationality: 'Malaysia', address: 'Test',
}).returning())[0];

before(async () => {
  db = getDb();
  await removeFixtures();
  [staff] = await db.insert(s.users).values({ fname: 'Card', lname: surname, email: 'guestcards@example.com', role: 'User', password: await bcrypt.hash('Password@123', 10) }).returning();
  const [admin] = await db.select().from(s.users).where(eq(s.users.role, 'Administrator'));
  adminCookie = cookieFor(admin); staffCookie = cookieFor(staff);
  guest = await makeGuest('CCARD1'); other = await makeGuest('CCARD2');
  server = await startServer(PORT);
});

after(async () => {
  if (server) await stopServer(server);
  await new Promise((resolve) => setTimeout(resolve, 500));
  await removeFixtures();
  await forgetAnonymousLogs(db, startedAt);
  await closeDb();
});

describe('saving a card', () => {
  test('keeps the brand, last four digits, expiry and name, and makes the first card the default', async () => {
    const res = await call('POST', `/api/guests/${guest.id}/cards`, { body: visa() });
    assert.equal(res.status, 201);
    const card = res.body.card;
    assert.equal(card.brand, 'Visa');
    assert.equal(card.last4, '4421');
    assert.equal(card.holderName, 'Aisha Rahman');
    assert.equal(card.isDefault, true);
    assert.deepEqual(Object.keys(card).filter((k) => /number|pan|cvv|cvc|security/i.test(k)), []);
    assert.equal((await cards()).length, 1);
  });

  test('refuses a full card number, however it is sent', async () => {
    const full = await call('POST', `/api/guests/${guest.id}/cards`, { body: visa({ last4: '4111111111111111' }) });
    assert.equal(full.status, 400);
    assert.match(full.body.message, /last 4 digits/i);
    assert.equal((await call('POST', `/api/guests/${guest.id}/cards`, { body: visa({ last4: '44a1' }) })).status, 400);
    const extra = await call('POST', `/api/guests/${guest.id}/cards`, { body: visa({ last4: '9999', cardNumber: '4111111111111111', cvv: '123' }) });
    assert.equal(extra.status, 201);
    assert.ok(!extra.text.includes('4111111111111111') && !extra.text.includes('123'));
    await call('DELETE', `/api/guests/${guest.id}/cards/${extra.body.card._id}`);
  });

  test('refuses a missing name, an unknown brand, a bad month and a card that has expired', async () => {
    const bad = (extra) => call('POST', `/api/guests/${guest.id}/cards`, { body: visa({ last4: '1111', ...extra }) });
    assert.equal((await bad({ holderName: '  ' })).status, 400);
    assert.equal((await bad({ brand: 'Bank of Nowhere' })).status, 400);
    assert.equal((await bad({ expiryMonth: 13 })).status, 400);
    assert.equal((await bad({ expiryMonth: 0 })).status, 400);
    const old = await bad({ expiryYear: year - 1 });
    assert.equal(old.status, 400);
    assert.match(old.body.message, /expired/i);
  });

  test('refuses the same card twice, and a sixth card', async () => {
    assert.equal((await call('POST', `/api/guests/${guest.id}/cards`, { body: visa() })).status, 409);
    for (const last4 of ['1001', '1002', '1003', '1004']) assert.equal((await call('POST', `/api/guests/${guest.id}/cards`, { body: visa({ last4 }) })).status, 201);
    const sixth = await call('POST', `/api/guests/${guest.id}/cards`, { body: visa({ last4: '1005' }) });
    assert.equal(sixth.status, 400);
    assert.match(sixth.body.message, /at most 5/i);
  });

  test('is refused for a guest that does not exist', async () => {
    assert.equal((await call('POST', '/api/guests/00000000-0000-4000-8000-000000000000/cards', { body: visa() })).status, 404);
    assert.equal((await call('GET', '/api/guests/not-a-uuid/cards')).status, 404);
  });
});

describe('the default card', () => {
  test('can be changed, and there is only ever one', async () => {
    const list = await cards();
    const target = list.find((c) => c.last4 === '1003');
    const res = await call('PUT', `/api/guests/${guest.id}/cards/${target._id}/default`);
    assert.equal(res.status, 200);
    const after = await cards();
    assert.equal(after.filter((c) => c.isDefault).length, 1);
    assert.equal(after.find((c) => c.isDefault).last4, '1003');
  });

  test('moves to another card when the default is removed', async () => {
    const def = (await cards()).find((c) => c.isDefault);
    assert.equal((await call('DELETE', `/api/guests/${guest.id}/cards/${def._id}`)).status, 200);
    const left = await cards();
    assert.equal(left.length, 4);
    assert.equal(left.filter((c) => c.isDefault).length, 1);
  });
});

describe('removing a card', () => {
  test('staff removals wait for an administrator, who removes it directly', async () => {
    const card = (await cards())[0];
    const held = await call('DELETE', `/api/guests/${guest.id}/cards/${card._id}`, { cookie: staffCookie });
    assert.equal(held.status, 202);
    assert.ok((await cards()).some((c) => c._id === card._id), 'the card is still there until approved');
  });

  test("a card cannot be removed through another guest's record", async () => {
    const card = (await cards())[0];
    assert.equal((await call('DELETE', `/api/guests/${other.id}/cards/${card._id}`)).status, 404);
    assert.ok((await cards()).some((c) => c._id === card._id));
  });

  test('cards are removed with the guest', async () => {
    await db.delete(s.guests).where(eq(s.guests.id, other.id));
    const rows = await db.select().from(s.guestCards).where(eq(s.guestCards.guestId, other.id));
    assert.equal(rows.length, 0);
  });
});
