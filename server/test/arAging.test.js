// Receivables: how old each company's debt is, and the statement a company is sent.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { eq, inArray, like } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs, pinNoTaxes } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');

const PORT = 5132;
const startedAt = new Date();
const surname = 'Winaging';
const tag = 'ZZAge';
let server, db, admin, adminCookie, guest, roomType, company, rival, restoreTaxes, nextRoom = 99781;

const cookieFor = (u) => `accessToken=${jwt.sign({ id: u.id, email: u.email, role: u.role }, process.env.JWT_SECRET, { expiresIn: '10m' })}`;
const call = async (method, path, { body, cookie = adminCookie } = {}) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};
let day = 1;
const book = async ({ companyId = company.id, nights = 2 } = {}) => {
  const key = (n) => new Date(Date.UTC(2039, 0, 1 + n)).toISOString().slice(0, 10);
  const from = key(day), to = key(day + nights);
  day += nights + 1;
  const res = await call('POST', '/api/reservation-list', { body: { customerId: guest.customerId, roomType: roomType.id, arrivalDate: from, departureDate: to, numAdults: 2, numChildren: 0, daysOfStay: nights, bookingChannel: 'Phone', ...(companyId ? { companyId } : {}) } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.reservation;
};
const addCharge = async (r, amount, category = 'Other') => {
  const res = await call('POST', '/api/folio', { body: { reservationId: r._id, description: `${category} item`, amount, category } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.charge;
};
const guestInvoice = async (r) => (await call('GET', `/api/invoices/reservation/${r._id}`)).body.invoice;
const windowsOf = async (r) => (await call('GET', `/api/folio-windows?reservationId=${r._id}`)).body.windows;
const invoiceOfWindow = async (w) => (await call('GET', `/api/invoices/window/${w._id}`)).body.invoice;
const account = async (c = company) => (await call('GET', `/api/companies/${c.id}/account`)).body;
const pay = (c, body) => call('POST', `/api/companies/${c.id}/payments`, { body });

/** A stay booked to the company whose whole bill is already on the company's invoice. */
const owedStay = async (nights = 2, c = company) => {
  const r = await book({ companyId: c.id, nights });
  const made = await call('POST', '/api/folio-windows', { body: { reservationId: r._id, companyId: c.id } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal((await call('PUT', `/api/reservation-list/${r._id}/room-window`, { body: { windowId: made.body.window._id } })).status, 200);
  return { r, window: made.body.window };
};

const removeFixtures = async () => {
  const people = await db.select({ id: s.guests.id }).from(s.guests).where(eq(s.guests.lastName, surname));
  if (people.length) {
    const stays = await db.select({ id: s.reservations.id }).from(s.reservations).where(inArray(s.reservations.customerId, people.map((p) => p.id)));
    const ids = stays.map((r) => r.id);
    if (ids.length) {
      await db.update(s.rooms).set({ currentReservationId: null }).where(inArray(s.rooms.currentReservationId, ids));
      await db.delete(s.folios).where(inArray(s.folios.reservationId, ids));
      await db.delete(s.invoices).where(inArray(s.invoices.reservationId, ids));
      await db.delete(s.reservations).where(inArray(s.reservations.id, ids));
    }
  }
  const types = await db.select().from(s.roomDetails).where(like(s.roomDetails.name, `${surname}%`));
  if (types.length) {
    const typeIds = types.map((t) => t.id);
    const roomIds = (await db.select({ id: s.rooms.id }).from(s.rooms).where(inArray(s.rooms.roomTypeId, typeIds))).map((r) => r.id);
    if (roomIds.length) await db.delete(s.housekeeping).where(inArray(s.housekeeping.roomId, roomIds));
    await db.delete(s.rooms).where(inArray(s.rooms.roomTypeId, typeIds));
    await db.delete(s.roomDetails).where(inArray(s.roomDetails.id, typeIds));
  }
  await db.delete(s.companies).where(like(s.companies.name, `${tag}%`));
  await db.delete(s.guests).where(eq(s.guests.lastName, surname));
  await db.delete(s.notifications).where(like(s.notifications.message, `%${surname}%`));
};

before(async () => {
  db = getDb();
  await removeFixtures();
  [admin] = await db.select().from(s.users).where(eq(s.users.role, 'Administrator'));
  adminCookie = cookieFor(admin);
  restoreTaxes = await pinNoTaxes(db, s.hotelSettings);
  [guest] = await db.insert(s.guests).values({
    customerId: 'CWINA1', firstName: 'Age1', lastName: surname, phone: '0100000051', email: 'winaging1@example.com',
    identification: 'WA-1', dateOfBirth: new Date('1990-01-01'), nationality: 'Malaysia', address: 'Test',
  }).returning();
  [roomType] = await db.insert(s.roomDetails).values({ name: `${surname} Standard`, description: 'Test', price: 100 }).returning();
  await db.insert(s.rooms).values(Array.from({ length: 6 }, (_, i) => ({ roomNumber: 99771 + i, roomTypeId: roomType.id, roomStatus: 'Vacant' })));
  [company] = await db.insert(s.companies).values({ name: `${tag} Corp`, termsDays: 30 }).returning();
  [rival] = await db.insert(s.companies).values({ name: `${tag} Rival`, termsDays: 14, billingEmail: 'billing@zzage.example' }).returning();
  server = await startServer(PORT);
});

after(async () => {
  if (server) await stopServer(server);
  await new Promise((resolve) => setTimeout(resolve, 500));
  await restoreTaxes?.();
  await removeFixtures();
  await forgetAnonymousLogs(db, startedAt);
  await closeDb();
});


const DAY = 86_400_000;
/** Sets an invoice's due date this many days before the hotel's business date (negative = still to come). */
const dueDaysAgo = async (invoice, days) => {
  const [{ businessDate }] = await db.select({ businessDate: s.hotelSettings.businessDate }).from(s.hotelSettings).limit(1);
  const base = new Date(`${businessDate ?? new Date().toISOString().slice(0, 10)}T00:00:00Z`).getTime();
  await db.update(s.invoices).set({ dueDate: new Date(base - days * DAY) }).where(eq(s.invoices.id, invoice._id));
};
const debt = async (c, daysLate) => {
  const { window, r } = await owedStay(1, c);
  const inv = await invoiceOfWindow(window);
  await dueDaysAgo(inv, daysLate);
  return { inv, r, window };
};
const fresh = async (name, extra = {}) => (await db.insert(s.companies).values({ name: `${tag} ${name}`, ...extra }).returning())[0];

describe('how old a debt is', () => {
  test('each invoice lands in the bucket for how many days past due it is', async () => {
    const c = await fresh('Buckets');
    for (const late of [-10, 0, 1, 30, 31, 60, 61, 90, 91, 400]) await debt(c, late);
    const a = await account(c);
    assert.deepEqual(a.aging, { current: 200, d30: 200, d60: 200, d90: 200, over90: 200 });
    assert.equal(a.owed, 1000);
    assert.equal(a.overdue, 800);
  });

  test('paid and void invoices are not in any bucket', async () => {
    const c = await fresh('Settled');
    const paid = await debt(c, 45);
    const voided = await debt(c, 45);
    await debt(c, 5);
    await call('POST', `/api/invoices/${paid.inv._id}/payment`, { body: { method: 'bank_transfer', amount: 100, reference: 'P' } });
    await db.update(s.invoices).set({ status: 'void' }).where(eq(s.invoices.id, voided.inv._id));
    assert.deepEqual((await account(c)).aging, { current: 0, d30: 100, d60: 0, d90: 0, over90: 0 });
  });

  test('a part-paid invoice counts only what is left', async () => {
    const c = await fresh('Partial');
    const { inv } = await debt(c, 70);
    await call('POST', `/api/invoices/${inv._id}/payment`, { body: { method: 'bank_transfer', amount: 30, reference: 'P' } });
    assert.equal((await account(c)).aging.d90, 70);
  });
});

describe('the receivables report', () => {
  test('lists each company that owes, largest first, with its buckets and the totals', async () => {
    const big = await fresh('Big'), small = await fresh('Small'), clear = await fresh('Clear');
    await debt(big, 40); await debt(big, 40); await debt(big, -5);
    await debt(small, 100);
    const { inv } = await debt(clear, 10);
    await call('POST', `/api/invoices/${inv._id}/payment`, { body: { method: 'bank_transfer', amount: 100, reference: 'C' } });
    const res = await call('GET', '/api/ar-aging');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const names = res.body.companies.map((c) => c.name);
    assert.ok(names.includes(big.name) && names.includes(small.name));
    assert.ok(!names.includes(clear.name), 'a company that owes nothing is left out');
    assert.ok(names.indexOf(big.name) < names.indexOf(small.name));
    const row = res.body.companies.find((c) => c.name === big.name);
    assert.deepEqual(row.aging, { current: 100, d30: 0, d60: 200, d90: 0, over90: 0 });
    assert.equal(row.owed, 300);
    const sum = (k) => res.body.companies.reduce((t, c) => t + c.aging[k], 0);
    for (const k of ['current', 'd30', 'd60', 'd90', 'over90']) assert.equal(res.body.totals.aging[k], sum(k), k);
    assert.equal(res.body.totals.owed, res.body.companies.reduce((t, c) => t + c.owed, 0));
    assert.ok(res.body.asOf);
  });
});

describe('a company statement', () => {
  test('shows what is owed, how old it is, and the payments of the last 60 days', async () => {
    const c = await fresh('Statement', { billingEmail: 'stmt@zzage.example' });
    await debt(c, 20);
    const old = await debt(c, 20);
    await call('POST', `/api/invoices/${old.inv._id}/payment`, { body: { method: 'bank_transfer', amount: 40, reference: 'RECENT-1' } });
    const ancient = await debt(c, 20);
    await call('POST', `/api/invoices/${ancient.inv._id}/payment`, { body: { method: 'bank_transfer', amount: 10, reference: 'ANCIENT-1' } });
    await db.update(s.invoicePayments).set({ paidAt: new Date(Date.now() - 90 * DAY) }).where(eq(s.invoicePayments.invoiceId, ancient.inv._id));
    const res = await call('GET', `/api/companies/${c.id}/statement`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.account.owed, 250);
    assert.equal(res.body.account.aging.d30, 250);
    assert.deepEqual(res.body.payments.map((p) => [p.reference, p.amount]), [['RECENT-1', 40]]);
    assert.equal(res.body.payments[0].invoiceNumber, old.inv.invoiceNumber);
    assert.ok(res.body.asOf);
  });

  test('is a PDF', async () => {
    const { window } = await owedStay(1, rival);
    assert.ok(window);
    const res = await fetch(`http://localhost:${PORT}/api/companies/${rival.id}/statement.pdf`, { headers: { Cookie: adminCookie } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    assert.ok((await res.arrayBuffer()).byteLength > 800);
    const ghost = await fetch(`http://localhost:${PORT}/api/companies/00000000-0000-4000-8000-000000000000/statement.pdf`, { headers: { Cookie: adminCookie } });
    assert.equal(ghost.status, 404);
  });

  test('is emailed to the company\'s billing email, and only when there is something to send it to', async () => {
    const noEmail = await fresh('NoEmail');
    await debt(noEmail, 5);
    const refused = await call('POST', `/api/companies/${noEmail.id}/statement/send`);
    assert.equal(refused.status, 400);
    assert.match(refused.body.message, /billing email/i);
    const nothing = await fresh('Nothing', { billingEmail: 'nothing@zzage.example' });
    const empty = await call('POST', `/api/companies/${nothing.id}/statement/send`);
    assert.equal(empty.status, 400);
    assert.match(empty.body.message, /owes nothing/i);
    // Email is not connected in tests, so reaching that complaint shows the company's own address was the one tried.
    const tried = await call('POST', `/api/companies/${rival.id}/statement/send`);
    assert.equal(tried.status, 500, JSON.stringify(tried.body));
    assert.match(tried.body.message, /not connected/i);
  });
});
