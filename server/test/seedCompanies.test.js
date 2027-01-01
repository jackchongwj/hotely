// The seed's company data: companies with rules, and stays billed to them (one group folio) with part payments.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { eq, inArray, like } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs, pinNoTaxes } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');
const { seedCompanies, billStaysToCompanies, COMPANY_SEED } = await import('../db/seedCompanies.js');

const PORT = 5133;
const startedAt = new Date();
const surname = 'Winseed';
const tag = 'ZZSeed';
let server, db, admin, adminCookie, guest, roomType, company, rival, restoreTaxes, nextRoom = 99681;

const cookieFor = (u) => `accessToken=${jwt.sign({ id: u.id, email: u.email, role: u.role }, process.env.JWT_SECRET, { expiresIn: '10m' })}`;
const call = async (method, path, { body, cookie = adminCookie } = {}) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};
let day = 1;
const book = async ({ companyId = company.id, nights = 2 } = {}) => {
  const key = (n) => new Date(Date.UTC(2040, 0, 1 + n)).toISOString().slice(0, 10);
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
  const owned = await db.select({ id: s.companies.id }).from(s.companies).where(like(s.companies.name, `${tag}%`));
  if (owned.length) {
    const wins = (await db.select({ id: s.folioWindows.id }).from(s.folioWindows).where(inArray(s.folioWindows.companyId, owned.map((c) => c.id)))).map((w) => w.id);
    if (wins.length) {
      await db.delete(s.invoices).where(inArray(s.invoices.windowId, wins));
      await db.delete(s.folioWindows).where(inArray(s.folioWindows.id, wins));
    }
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
    customerId: 'CWINS1', firstName: 'Seed1', lastName: surname, phone: '0100000061', email: 'winseed1@example.com',
    identification: 'WS-1', dateOfBirth: new Date('1990-01-01'), nationality: 'Malaysia', address: 'Test',
  }).returning();
  [roomType] = await db.insert(s.roomDetails).values({ name: `${surname} Standard`, description: 'Test', price: 100 }).returning();
  await db.insert(s.rooms).values(Array.from({ length: 6 }, (_, i) => ({ roomNumber: 99671 + i, roomTypeId: roomType.id, roomStatus: 'Vacant' })));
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


describe('the seeded companies', () => {
  test('are added with terms, limits and a routing rule, and one is switched off', async () => {
    const made = await seedCompanies(db, { corporatePlanId: null, prefix: `${tag} ` });
    assert.equal(made.length, COMPANY_SEED.length);
    const byName = Object.fromEntries(made.map((c) => [c.name, c]));
    const axiata = byName[`${tag} Axiata Group`];
    assert.ok(axiata);
    assert.equal(axiata.routingRules.room, 'company');
    assert.equal(axiata.termsDays, 45);
    assert.ok(made.some((c) => c.active === false), 'one company is switched off');
    assert.ok(made.some((c) => c.type === 'travel_agent'));
  });
});

describe('billing seeded stays to companies', () => {
  test('puts each stay on its company invoice, a group folio on one invoice, and a part payment on the first', async () => {
    const [co] = await seedCompanies(db, { corporatePlanId: null, prefix: `${tag} B `, only: 1 });
    const stays = [await book({ companyId: null }), await book({ companyId: null }), await book({ companyId: null })];
    const out = await billStaysToCompanies(db, [
      { reservationId: stays[0]._id, companyId: co.id, paid: 50 },
      { reservationId: stays[1]._id, companyId: co.id, group: 'Annual conference' },
      { reservationId: stays[2]._id, companyId: co.id, group: 'Annual conference' },
    ]);
    assert.equal(out.invoices.length, 2, 'one stay invoice and one group invoice');
    const a = await call('GET', `/api/companies/${co.id}/account`);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.equal(a.body.owed, 200 + 400 - 50);
    assert.equal(a.body.invoices.length, 2);
    assert.ok(a.body.invoices.some((i) => i.master && i.windowLabel === 'Annual conference'));
    const solo = a.body.invoices.find((i) => !i.master);
    assert.equal(solo.balance, 150);
    const [stay] = await db.select().from(s.reservations).where(eq(s.reservations.id, stays[0]._id));
    assert.equal(stay.companyId, co.id);
    assert.ok(stay.roomWindowId);
  });
});
