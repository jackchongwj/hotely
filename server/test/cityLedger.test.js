// The city ledger: what a company owes is the sum of its open company invoices. A guest's bill can be transferred
// to the company it was booked under, and the company pays any number of invoices with one transfer.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { eq, inArray, like } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs, pinNoTaxes } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');

const PORT = 5131;
const startedAt = new Date();
const surname = 'Wincity';
const tag = 'ZZCity';
let server, db, admin, adminCookie, guest, roomType, company, rival, restoreTaxes, nextRoom = 99981;

const cookieFor = (u) => `accessToken=${jwt.sign({ id: u.id, email: u.email, role: u.role }, process.env.JWT_SECRET, { expiresIn: '10m' })}`;
const call = async (method, path, { body, cookie = adminCookie } = {}) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};
let day = 1;
const book = async ({ companyId = company.id, nights = 2 } = {}) => {
  const key = (n) => new Date(Date.UTC(2038, 0, 1 + n)).toISOString().slice(0, 10);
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
const companyWindowOf = async (r) => (await windowsOf(r)).find((w) => w.billTo === 'company' && !w.master);
const invoiceOfWindow = async (w) => (await call('GET', `/api/invoices/window/${w._id}`)).body.invoice;
const transfer = (r, opts = {}) => call('POST', `/api/reservation-list/${r._id}/transfer-to-company`, opts);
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
    customerId: 'CWINC1', firstName: 'City1', lastName: surname, phone: '0100000041', email: 'wincity1@example.com',
    identification: 'WC-1', dateOfBirth: new Date('1990-01-01'), nationality: 'Malaysia', address: 'Test',
  }).returning();
  [roomType] = await db.insert(s.roomDetails).values({ name: `${surname} Standard`, description: 'Test', price: 100 }).returning();
  await db.insert(s.rooms).values(Array.from({ length: 6 }, (_, i) => ({ roomNumber: 99971 + i, roomTypeId: roomType.id, roomStatus: 'Vacant' })));
  [company] = await db.insert(s.companies).values({ name: `${tag} Corp`, termsDays: 30 }).returning();
  [rival] = await db.insert(s.companies).values({ name: `${tag} Rival`, termsDays: 14 }).returning();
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

describe('when a company invoice falls due', () => {
  test('on the departure date plus the company\'s payment terms', async () => {
    const { r, window } = await owedStay(2, company);
    const inv = await invoiceOfWindow(window);
    const due = new Date(r.departureDate);
    due.setUTCDate(due.getUTCDate() + 30);
    assert.equal(String(inv.dueDate).slice(0, 10), due.toISOString().slice(0, 10));
    const other = await owedStay(2, rival);
    const inv2 = await invoiceOfWindow(other.window);
    const due2 = new Date(other.r.departureDate);
    due2.setUTCDate(due2.getUTCDate() + 14);
    assert.equal(String(inv2.dueDate).slice(0, 10), due2.toISOString().slice(0, 10));
  });

  test('a guest\'s own invoice still falls due on departure', async () => {
    const r = await book({ companyId: null });
    const inv = await guestInvoice(r);
    assert.equal(String(inv.dueDate).slice(0, 10), String(r.departureDate).slice(0, 10));
  });
});

describe('transferring a guest\'s bill to the company', () => {
  test('moves the room and every charge to the company window', async () => {
    const r = await book();
    await addCharge(r, 40, 'Spa');
    assert.equal((await guestInvoice(r)).total, 240);
    const res = await transfer(r);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await guestInvoice(r)).total, 0);
    const cw = await companyWindowOf(r);
    assert.ok(cw);
    assert.equal(cw.roomBlock, true);
    assert.equal((await invoiceOfWindow(cw)).total, 240);
  });

  test('works on a stay that already has a company window with something in it', async () => {
    const r = await book();
    const cw = (await call('POST', '/api/folio-windows', { body: { reservationId: r._id, companyId: company.id } })).body.window;
    const c1 = await addCharge(r, 25, 'Phone');
    await call('POST', `/api/folio/${c1._id}/move`, { body: { windowId: cw._id } });
    await addCharge(r, 15, 'Minibar');
    assert.equal((await transfer(r)).status, 200);
    assert.equal((await invoiceOfWindow(cw)).total, 240);
    assert.equal((await guestInvoice(r)).total, 0);
  });

  test('is refused once the guest has paid something, and changes nothing', async () => {
    const r = await book();
    const inv = await guestInvoice(r);
    assert.equal((await call('POST', `/api/invoices/${inv._id}/payment`, { body: { method: 'cash', amount: 50 } })).status, 200);
    const res = await transfer(r);
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.match(res.body.message, /paid/i);
    assert.equal((await guestInvoice(r)).total, 200);
    assert.equal(await companyWindowOf(r), undefined);
  });

  test('is refused for a stay with no company, a company switched off, or nothing to transfer', async () => {
    const plain = await book({ companyId: null });
    assert.equal((await transfer(plain)).status, 400);
    const r = await book();
    await db.update(s.companies).set({ active: false }).where(eq(s.companies.id, company.id));
    try { assert.equal((await transfer(r)).status, 400); } finally { await db.update(s.companies).set({ active: true }).where(eq(s.companies.id, company.id)); }
    const done = await book();
    await transfer(done);
    assert.equal((await transfer(done)).status, 400);
    assert.equal((await transfer({ _id: '00000000-0000-4000-8000-000000000000' })).status, 404);
  });
});

describe('what a company owes', () => {
  test('is the open company invoices, with how much is overdue', async () => {
    const before = await account();
    const a = await owedStay(2);
    const b = await owedStay(1);
    const invB = await invoiceOfWindow(b.window);
    await db.update(s.invoices).set({ dueDate: new Date('2020-01-01') }).where(eq(s.invoices.id, invB._id));
    const now = await account();
    assert.equal(now.owed - before.owed, 300);
    assert.equal(now.overdue - before.overdue, 100);
    const row = now.invoices.find((i) => i._id === invB._id);
    assert.equal(row.balance, 100);
    assert.ok(row.daysOverdue > 0);
    assert.equal(row.reservationCode, b.r.reservationId);
    assert.ok(now.invoices.some((i) => i.reservationCode === a.r.reservationId));
  });

  test('does not count paid or void invoices, or what guests owe', async () => {
    const [fresh] = await db.insert(s.companies).values({ name: `${tag} Fresh` }).returning();
    const { window } = await owedStay(1, fresh);
    const guestOwes = await book({ companyId: fresh.id });
    await guestInvoice(guestOwes);
    const inv = await invoiceOfWindow(window);
    assert.equal((await account(fresh)).owed, 100);
    await call('POST', `/api/invoices/${inv._id}/payment`, { body: { method: 'bank_transfer', amount: 100, reference: 'X' } });
    assert.equal((await account(fresh)).owed, 0);
  });

  test('warns when the credit limit is passed, and only warns', async () => {
    const [limited] = await db.insert(s.companies).values({ name: `${tag} Limited`, creditLimit: 150 }).returning();
    await owedStay(1, limited);
    assert.equal((await account(limited)).overLimit, false);
    await owedStay(1, limited);
    const a = await account(limited);
    assert.equal(a.creditLimit, 150);
    assert.equal(a.overLimit, true);
    await owedStay(1, limited);
    assert.equal((await account(limited)).owed, 300);
    await db.update(s.companies).set({ creditLimit: null }).where(eq(s.companies.id, limited.id));
    assert.equal((await account(limited)).overLimit, false);
  });

  test('is on the company list too', async () => {
    const listed = (await call('GET', `/api/companies?search=${encodeURIComponent(company.name)}`)).body.companies[0];
    assert.equal(typeof listed.owed, 'number');
    assert.equal(typeof listed.overdue, 'number');
  });

  test('an unknown company has no account', async () => {
    assert.equal((await call('GET', '/api/companies/00000000-0000-4000-8000-000000000000/account')).status, 404);
  });
});

describe('a company paying', () => {
  let paying;
  before(async () => { [paying] = await db.insert(s.companies).values({ name: `${tag} Payer` }).returning(); });

  test('one transfer pays the oldest invoices first and shows how it was split', async () => {
    const first = await owedStay(2, paying);   // 200
    const second = await owedStay(1, paying);  // 100
    const third = await owedStay(1, paying);   // 100
    const [i1, i2, i3] = [await invoiceOfWindow(first.window), await invoiceOfWindow(second.window), await invoiceOfWindow(third.window)];
    await db.update(s.invoices).set({ createdAt: new Date('2030-01-01') }).where(eq(s.invoices.id, i1._id));
    await db.update(s.invoices).set({ createdAt: new Date('2030-02-01') }).where(eq(s.invoices.id, i2._id));
    await db.update(s.invoices).set({ createdAt: new Date('2030-03-01') }).where(eq(s.invoices.id, i3._id));
    const res = await pay(paying, { amount: 250, reference: 'BANK-777' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.allocations.map((a) => [a.invoiceId, a.amount]), [[i1._id, 200], [i2._id, 50]]);
    const [a1, a2, a3] = [await invoiceOfWindow(first.window), await invoiceOfWindow(second.window), await invoiceOfWindow(third.window)];
    assert.equal(a1.status, 'paid');
    assert.equal(a2.status, 'partial');
    assert.equal(a2.balance, 50);
    assert.equal(a3.balance, 100);
    assert.equal(a1.payments[0].method, 'bank_transfer');
    assert.equal(a1.payments[0].reference, 'BANK-777');
    assert.equal((await account(paying)).owed, 150);
  });

  test('paying more than is owed is refused and records nothing', async () => {
    const { window } = await owedStay(1, paying);
    const before = (await account(paying)).owed;
    const res = await pay(paying, { amount: before + 1, reference: 'TOO-MUCH' });
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.match(res.body.message, /owes|more than/i);
    assert.equal((await account(paying)).owed, before);
    assert.equal((await invoiceOfWindow(window)).payments.length, 0);
  });

  test('needs a positive amount and a known company', async () => {
    assert.equal((await pay(paying, { amount: 0 })).status, 400);
    assert.equal((await pay(paying, { amount: -5 })).status, 400);
    assert.equal((await pay(paying, {})).status, 400);
    assert.equal((await call('POST', '/api/companies/00000000-0000-4000-8000-000000000000/payments', { body: { amount: 10 } })).status, 404);
  });

  test('skips a void invoice', async () => {
    const [clean] = await db.insert(s.companies).values({ name: `${tag} Voider` }).returning();
    const a = await owedStay(1, clean);
    const b = await owedStay(1, clean);
    const invA = await invoiceOfWindow(a.window);
    await db.update(s.invoices).set({ status: 'void' }).where(eq(s.invoices.id, invA._id));
    const res = await pay(clean, { amount: 100, reference: 'V' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.allocations.length, 1);
    assert.equal((await invoiceOfWindow(b.window)).status, 'paid');
  });
});
