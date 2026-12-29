// What a stay costs comes from its stored nights, so repricing a room type never changes a booking that was already made.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { eq, inArray, like } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs, pinNoTaxes } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');

const PORT = 5119;
const startedAt = new Date();
const surname = 'Ratestay';
let server, db, guest, type, cookie, restoreTaxes, settingsBefore;

const call = async (method, path, body) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, text, body: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};
const setPrice = (price) => db.update(s.roomDetails).set({ price }).where(eq(s.roomDetails.id, type.id));
const book = async (arrival, departure) => {
  const nights = Math.round((Date.parse(departure) - Date.parse(arrival)) / 86400000);
  const res = await call('POST', '/api/reservation-list', { customerId: guest.customerId, roomType: type.id, arrivalDate: arrival, departureDate: departure, numAdults: 1, numChildren: 0, daysOfStay: nights, bookingChannel: 'Phone' });
  assert.equal(res.status, 201, res.text);
  return res.body.reservation;
};
const summary = async () => (await call('GET', '/api/reservation-list/summary')).body;

const removeFixtures = async () => {
  const types = await db.select().from(s.roomDetails).where(like(s.roomDetails.name, `${surname}%`));
  if (types.length) {
    const typeIds = types.map((t) => t.id);
    const booked = await db.select().from(s.reservations).where(inArray(s.reservations.roomTypeId, typeIds));
    if (booked.length) {
      const ids = booked.map((r) => r.id);
      const invs = await db.select().from(s.invoices).where(inArray(s.invoices.reservationId, ids));
      if (invs.length) {
        await db.delete(s.invoicePayments).where(inArray(s.invoicePayments.invoiceId, invs.map((i) => i.id)));
        await db.delete(s.invoices).where(inArray(s.invoices.id, invs.map((i) => i.id)));
      }
      await db.delete(s.reservations).where(inArray(s.reservations.id, ids));
    }
    await db.delete(s.rooms).where(inArray(s.rooms.roomTypeId, typeIds));
    await db.delete(s.roomDetails).where(inArray(s.roomDetails.id, typeIds));
  }
  await db.delete(s.guests).where(eq(s.guests.lastName, surname));
};

before(async () => {
  db = getDb();
  await removeFixtures();
  const [admin] = await db.select().from(s.users).where(eq(s.users.role, 'Administrator'));
  cookie = `accessToken=${jwt.sign({ id: admin.id, email: admin.email, role: admin.role }, process.env.JWT_SECRET, { expiresIn: '10m' })}`;
  restoreTaxes = await pinNoTaxes(db, s.hotelSettings);
  [settingsBefore] = await db.select().from(s.hotelSettings).limit(1);
  await db.update(s.hotelSettings).set({ depositType: 'percent', depositPercent: 50 }).where(eq(s.hotelSettings.id, settingsBefore.id));
  [guest] = await db.insert(s.guests).values({
    customerId: 'CRATES', firstName: 'Rate', lastName: surname, phone: '0100000009', email: 'ratestay@example.com',
    identification: 'RS-1', dateOfBirth: new Date('1990-01-01'), nationality: 'Malaysia', address: 'Test',
  }).returning();
  [type] = await db.insert(s.roomDetails).values({ name: `${surname} Room`, description: 'Test', price: 100 }).returning();
  await db.insert(s.rooms).values([{ roomNumber: 99991, roomTypeId: type.id, roomStatus: 'Vacant' }, { roomNumber: 99992, roomTypeId: type.id, roomStatus: 'Vacant' }]);
  server = await startServer(PORT);
});

after(async () => {
  if (server) await stopServer(server);
  await new Promise((resolve) => setTimeout(resolve, 500));
  await removeFixtures();
  await db.update(s.hotelSettings).set({ depositType: settingsBefore.depositType, depositPercent: settingsBefore.depositPercent }).where(eq(s.hotelSettings.id, settingsBefore.id));
  if (restoreTaxes) await restoreTaxes();
  await forgetAnonymousLogs(db, startedAt);
  await closeDb();
});

describe('the invoice', () => {
  test('prices the room at what the nights were booked at, even if the price changed before the invoice was made', async () => {
    const r = await book('2031-03-10', '2031-03-12');
    await setPrice(250);
    try {
      const { body } = await call('GET', `/api/invoices/reservation/${r._id}`);
      const room = body.invoice.lineItems[0];
      assert.deepEqual([room.description, room.quantity, room.unitPrice, room.total], [`${type.name} × 2 nights`, 2, 100, 200]);
      assert.equal(body.invoice.subtotal, 200);
    } finally { await setPrice(100); }
  });

  test('has a line for each rate when a stay was extended at a new price', async () => {
    const r = await book('2031-04-10', '2031-04-12');
    await setPrice(150);
    try {
      assert.equal((await call('PUT', `/api/reservation-list/${r._id}/extend`, { departureDate: '2031-04-13' })).status, 200);
      const { body } = await call('GET', `/api/invoices/reservation/${r._id}`);
      assert.deepEqual(body.invoice.lineItems.map((l) => [l.description, l.unitPrice, l.total]), [[`${type.name} × 2 nights`, 100, 200], [`${type.name} × 1 night`, 150, 150]]);
      assert.equal(body.invoice.subtotal, 350);
    } finally { await setPrice(100); }
  });

  test('a booking made before nights were stored is priced at today\'s rate the first time it is needed', async () => {
    const [old] = await db.insert(s.reservations).values({
      reservationId: 'RS-OLD', customerId: guest.id, numAdults: 1, numChildren: 0, roomTypeId: type.id, bookingChannel: 'Phone',
      arrivalDate: new Date('2031-05-10T00:00:00Z'), departureDate: new Date('2031-05-12T00:00:00Z'), daysOfStay: 2,
    }).returning();
    const { body } = await call('GET', `/api/invoices/reservation/${old.id}`);
    assert.equal(body.invoice.subtotal, 200);
    assert.equal((await db.select().from(s.reservationNights).where(eq(s.reservationNights.reservationId, old.id))).length, 2);
  });
});

describe('what staff see of a reservation', () => {
  test('carries the room charge from its nights, not from the current price', async () => {
    const r = await book('2031-06-10', '2031-06-12');
    assert.equal(r.roomCharge, 200);
    await setPrice(400);
    try {
      const { body } = await call('GET', `/api/guests/${guest.id}/reservations`);
      const row = body.reservations.find((x) => x._id === r._id);
      assert.equal(row.roomCharge, 200);
      assert.equal(row.roomType.price, 400, 'the room type still shows today\'s price');
    } finally { await setPrice(100); }
  });

  test('the billing summary adds each booking at its stored charge', async () => {
    const before = await summary();
    const r = await book('2031-07-10', '2031-07-13');
    await setPrice(500);
    try {
      assert.equal((await summary()).pending - before.pending, 300);
      assert.equal(r.roomCharge, 300);
    } finally { await setPrice(100); }
  });

  test('the CSV export shows the stored total', async () => {
    const r = await book('2031-08-10', '2031-08-12');
    await setPrice(900);
    try {
      const csv = (await call('GET', '/api/export/reservations')).text;
      const line = csv.split('\n').find((l) => l.startsWith(`"${r.reservationId}"`));
      assert.ok(line, 'the booking is in the export');
      assert.equal(line.split(',')[9], '"200"');
    } finally { await setPrice(100); }
  });
});

describe('the deposit', () => {
  test('is a share of the stored room charge, so a price change does not move it', async () => {
    const r = await book('2031-09-10', '2031-09-12');
    await setPrice(1000);
    try {
      const { body } = await call('GET', `/api/reservation-list/${r._id}/deposit`);
      assert.equal(body.required, 100);
    } finally { await setPrice(100); }
  });
});
