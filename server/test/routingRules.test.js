// A company's routing rule decides, when a charge is posted or the guest checks in, whether it goes to the
// company's window or stays with the guest. It only ever applies to new charges.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { eq, inArray, like } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs, pinNoTaxes } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');

const PORT = 5130;
const startedAt = new Date();
const surname = 'Winrule';
const tag = 'ZZRule';
let server, db, admin, adminCookie, guest, roomType, company, restoreTaxes, nextRoom = 99881;

const cookieFor = (u) => `accessToken=${jwt.sign({ id: u.id, email: u.email, role: u.role }, process.env.JWT_SECRET, { expiresIn: '10m' })}`;
const call = async (method, path, { body, cookie = adminCookie } = {}) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};
let day = 1;
const book = async ({ companyId = company.id } = {}) => {
  const key = (n) => new Date(Date.UTC(2037, 0, 1 + n)).toISOString().slice(0, 10);
  const from = key(day), to = key(day + 2);
  day += 3;
  const res = await call('POST', '/api/reservation-list', { body: { customerId: guest.customerId, roomType: roomType.id, arrivalDate: from, departureDate: to, numAdults: 2, numChildren: 0, daysOfStay: 2, bookingChannel: 'Phone', ...(companyId ? { companyId } : {}) } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.reservation;
};
const checkIn = async (r) => {
  const [room] = await db.insert(s.rooms).values({ roomNumber: nextRoom++, roomTypeId: roomType.id, roomStatus: 'Vacant' }).returning();
  const res = await call('PUT', `/api/reservation-list/${r._id}/check-in`, { body: { roomId: room.id } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
};
const addCharge = async (r, amount, category, description = `${category} item`) => {
  const res = await call('POST', '/api/folio', { body: { reservationId: r._id, description, amount, category } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.charge;
};
const invoiceOfWindow = async (w) => (await call('GET', `/api/invoices/window/${w._id}`)).body.invoice;
const guestInvoice = async (r) => (await call('GET', `/api/invoices/reservation/${r._id}`)).body.invoice;
const windowsOf = async (r) => (await call('GET', `/api/folio-windows?reservationId=${r._id}`)).body.windows;
const companyWindowOf = async (r) => (await windowsOf(r)).find((w) => w.billTo === 'company' && !w.master);
const setRule = (c, routingRules) => call('PUT', `/api/companies/${c.id}`, { body: { routingRules } });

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
    customerId: 'CWINR1', firstName: 'Rule1', lastName: surname, phone: '0100000031', email: 'winrule1@example.com',
    identification: 'WR-1', dateOfBirth: new Date('1990-01-01'), nationality: 'Malaysia', address: 'Test',
  }).returning();
  [roomType] = await db.insert(s.roomDetails).values({ name: `${surname} Standard`, description: 'Test', price: 100 }).returning();
  await db.insert(s.rooms).values(Array.from({ length: 10 }, (_, i) => ({ roomNumber: 99871 + i, roomTypeId: roomType.id, roomStatus: 'Vacant' })));
  [company] = await db.insert(s.companies).values({ name: `${tag} Corp`, billingEmail: '' }).returning();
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

const reset = () => setRule(company, { room: 'guest', categories: {} });

describe('saving a rule', () => {
  test('is kept on the company and returned with it', async () => {
    const res = await setRule(company, { room: 'company', categories: { Minibar: 'company', Spa: 'guest' } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.company.routingRules, { room: 'company', categories: { Minibar: 'company', Spa: 'guest' } });
    const listed = (await call('GET', `/api/companies?search=${encodeURIComponent(company.name)}`)).body.companies[0];
    assert.equal(listed.routingRules.room, 'company');
    await reset();
  });

  test('a new company starts with everything on the guest', async () => {
    const res = await call('POST', '/api/companies', { body: { name: `${tag} Fresh` } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.deepEqual(res.body.company.routingRules, { room: 'guest', categories: {} });
  });

  test('refuses a place that is not company or guest, and a category that does not exist', async () => {
    assert.equal((await setRule(company, { room: 'both', categories: {} })).status, 400);
    assert.equal((await setRule(company, { room: 'guest', categories: { Minibar: 'nobody' } })).status, 400);
    assert.equal((await setRule(company, { room: 'guest', categories: { Jetpack: 'company' } })).status, 400);
  });
});

describe('posting a charge', () => {
  before(async () => { await setRule(company, { room: 'guest', categories: { Minibar: 'company', Laundry: 'company' } }); });
  after(reset);

  test('a category set to the company goes to its window; the others stay with the guest', async () => {
    const r = await book();
    const mini = await addCharge(r, 30, 'Minibar');
    const spa = await addCharge(r, 50, 'Spa');
    const cw = await companyWindowOf(r);
    assert.ok(cw, 'the company window was made');
    assert.equal(mini.windowId, cw._id);
    assert.ok(spa.windowId == null);
    assert.equal((await invoiceOfWindow(cw)).total, 30);
    assert.equal((await guestInvoice(r)).total, 250);
  });

  test('the company window is made once, however many charges use it', async () => {
    const r = await book();
    await addCharge(r, 10, 'Minibar');
    await addCharge(r, 15, 'Laundry');
    const windows = (await windowsOf(r)).filter((w) => w.billTo === 'company' && !w.master);
    assert.equal(windows.length, 1);
    assert.equal((await invoiceOfWindow(windows[0])).total, 25);
  });

  test('a stay not booked to a company is not affected', async () => {
    const r = await book({ companyId: null });
    const mini = await addCharge(r, 30, 'Minibar');
    assert.ok(mini.windowId == null);
    assert.equal((await windowsOf(r)).filter((w) => w.billTo === 'company').length, 0);
  });

  test('a company that is over its credit limit still gets the charge; the limit only warns', async () => {
    await db.update(s.companies).set({ creditLimit: 1 }).where(eq(s.companies.id, company.id));
    try {
      const r = await book();
      const mini = await addCharge(r, 500, 'Minibar');
      assert.ok(mini.windowId);
    } finally {
      await db.update(s.companies).set({ creditLimit: null }).where(eq(s.companies.id, company.id));
    }
  });

  test('a company that has been switched off stops taking new charges; they go to the guest', async () => {
    const r = await book();
    await db.update(s.companies).set({ active: false }).where(eq(s.companies.id, company.id));
    try {
      const mini = await addCharge(r, 30, 'Minibar');
      assert.ok(mini.windowId == null);
      assert.equal((await windowsOf(r)).filter((w) => w.billTo === 'company' && !w.master).length, 0);
    } finally {
      await db.update(s.companies).set({ active: true }).where(eq(s.companies.id, company.id));
    }
  });

  test('changing the rule does not move charges that were already posted', async () => {
    const r = await book();
    const mini = await addCharge(r, 30, 'Minibar');
    await setRule(company, { room: 'guest', categories: {} });
    const [stored] = await db.select().from(s.folios).where(eq(s.folios.id, mini._id));
    assert.equal(stored.windowId, mini.windowId);
    const later = await addCharge(r, 20, 'Minibar');
    assert.ok(later.windowId == null);
    await setRule(company, { room: 'guest', categories: { Minibar: 'company', Laundry: 'company' } });
  });
});

describe('checking in', () => {
  after(reset);

  test('a rule that sends the room to the company puts the room block in its window', async () => {
    await setRule(company, { room: 'company', categories: {} });
    const r = await book();
    assert.equal((await windowsOf(r)).filter((w) => w.billTo === 'company' && !w.master).length, 0);
    await checkIn(r);
    const cw = await companyWindowOf(r);
    assert.ok(cw, 'the company window was made at check-in');
    assert.equal(cw.roomBlock, true);
    assert.equal((await invoiceOfWindow(cw)).total, 200);
    assert.equal((await guestInvoice(r)).total, 0);
  });

  test('no deposit is asked of the guest once the company pays for the room', async () => {
    const [settings] = await db.select().from(s.hotelSettings);
    await db.update(s.hotelSettings).set({ depositType: 'percent', depositPercent: 30 }).where(eq(s.hotelSettings.id, settings.id));
    try {
      await setRule(company, { room: 'company', categories: {} });
      const r = await book();
      const before = (await call('GET', `/api/reservation-list/${r._id}/deposit`)).body;
      assert.ok(before.required > 0, 'a deposit is asked at booking, before the room is routed');
      await checkIn(r);
      const after = (await call('GET', `/api/reservation-list/${r._id}/deposit`)).body;
      assert.equal(after.required, 0);
      assert.equal(after.outstanding, 0);
    } finally {
      await db.update(s.hotelSettings).set({ depositType: settings.depositType, depositPercent: settings.depositPercent }).where(eq(s.hotelSettings.id, settings.id));
    }
  });

  test('a rule that keeps the room with the guest leaves the room block alone', async () => {
    await setRule(company, { room: 'guest', categories: {} });
    const r = await book();
    await checkIn(r);
    assert.equal((await windowsOf(r)).filter((w) => w.billTo === 'company' && !w.master).length, 0);
    assert.equal((await guestInvoice(r)).total, 200);
  });

  test('a switched-off company does not take the room at check-in', async () => {
    await setRule(company, { room: 'company', categories: {} });
    const r = await book();
    await db.update(s.companies).set({ active: false }).where(eq(s.companies.id, company.id));
    try {
      await checkIn(r);
      assert.equal((await guestInvoice(r)).total, 200);
    } finally {
      await db.update(s.companies).set({ active: true }).where(eq(s.companies.id, company.id));
    }
  });

  test('check-in still works when the room is routed: the guest window does not block check-out', async () => {
    await setRule(company, { room: 'company', categories: {} });
    const r = await book();
    await checkIn(r);
    await guestInvoice(r);
    assert.equal((await call('PUT', `/api/reservation-list/${r._id}/check-out`)).status, 200);
  });
});
