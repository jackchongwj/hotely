// Every night of a stay keeps the price it was booked at. Creates its own guest, room types and bookings and removes them afterwards.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { eq, inArray, like } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');
const { bookRoom } = await import('../controllers/reservation.controller.js');

const PORT = 5118;
const startedAt = new Date();
const surname = 'Nightrate';
let server, db, guest, cheap, dear, cookie;

const call = async (method, path, body) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const nightsOf = async (reservationId) =>
  (await db.select().from(s.reservationNights).where(eq(s.reservationNights.reservationId, reservationId))).sort((a, b) => a.stayDate.localeCompare(b.stayDate)).map((n) => [n.stayDate, n.rate]);
const book = async (arrival, departure, type = cheap) => {
  const nights = Math.round((Date.parse(departure) - Date.parse(arrival)) / 86400000);
  const res = await call('POST', '/api/reservation-list', { customerId: guest.customerId, roomType: type.id, arrivalDate: arrival, departureDate: departure, numAdults: 1, numChildren: 0, daysOfStay: nights, bookingChannel: 'Phone' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.reservation._id;
};
const setPrice = (type, price) => db.update(s.roomDetails).set({ price }).where(eq(s.roomDetails.id, type.id));

const removeFixtures = async () => {
  const types = await db.select().from(s.roomDetails).where(like(s.roomDetails.name, `${surname}%`));
  if (types.length) {
    const typeIds = types.map((t) => t.id);
    const booked = await db.select().from(s.reservations).where(inArray(s.reservations.roomTypeId, typeIds));
    if (booked.length) await db.delete(s.reservations).where(inArray(s.reservations.id, booked.map((r) => r.id)));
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
  [guest] = await db.insert(s.guests).values({
    customerId: 'CNIGHT', firstName: 'Night', lastName: surname, phone: '0100000007', email: 'nightrate@example.com',
    identification: 'NR-1', dateOfBirth: new Date('1990-01-01'), nationality: 'Malaysia', address: 'Test',
  }).returning();
  [cheap] = await db.insert(s.roomDetails).values({ name: `${surname} Standard`, description: 'Test', price: 100 }).returning();
  [dear] = await db.insert(s.roomDetails).values({ name: `${surname} Suite`, description: 'Test', price: 300 }).returning();
  await db.insert(s.rooms).values([
    { roomNumber: 99981, roomTypeId: cheap.id, roomStatus: 'Vacant' }, { roomNumber: 99982, roomTypeId: cheap.id, roomStatus: 'Vacant' },
    { roomNumber: 99983, roomTypeId: dear.id, roomStatus: 'Vacant' },
  ]);
  server = await startServer(PORT);
});

after(async () => {
  if (server) await stopServer(server);
  await new Promise((resolve) => setTimeout(resolve, 500));
  await removeFixtures();
  await forgetAnonymousLogs(db, startedAt);
  await closeDb();
});

describe('booking', () => {
  test('writes each night at the price of the day it was booked', async () => {
    const id = await book('2031-03-10', '2031-03-13');
    assert.deepEqual(await nightsOf(id), [['2031-03-10', 100], ['2031-03-11', 100], ['2031-03-12', 100]]);
  });

  test('a booking imported from a platform gets its nights too', async () => {
    await setPrice(cheap, 100);
    const r = await bookRoom(guest, cheap, { numAdults: 1, numChildren: 0, daysOfStay: 2, arrivalDate: '2031-04-01', departureDate: '2031-04-03', bookingChannel: 'Agoda' });
    assert.deepEqual(await nightsOf(r.id), [['2031-04-01', 100], ['2031-04-02', 100]]);
  });
});

describe('after the room price changes', () => {
  test('existing nights keep their price and a stay extended later prices only the new night', async () => {
    const id = await book('2031-05-10', '2031-05-12');
    await setPrice(cheap, 150);
    try {
      assert.deepEqual(await nightsOf(id), [['2031-05-10', 100], ['2031-05-11', 100]]);
      const res = await call('PUT', `/api/reservation-list/${id}/extend`, { departureDate: '2031-05-13' });
      assert.equal(res.status, 200);
      assert.deepEqual(await nightsOf(id), [['2031-05-10', 100], ['2031-05-11', 100], ['2031-05-12', 150]]);
    } finally { await setPrice(cheap, 100); }
  });

  test('editing only the guest count leaves every night alone', async () => {
    const id = await book('2031-06-10', '2031-06-12');
    await setPrice(cheap, 175);
    try {
      assert.equal((await call('PATCH', `/api/reservation-list/${id}`, { numAdults: 2 })).status, 200);
      assert.deepEqual(await nightsOf(id), [['2031-06-10', 100], ['2031-06-11', 100]]);
    } finally { await setPrice(cheap, 100); }
  });
});

describe('editing the dates', () => {
  test('shortening drops the last nights and keeps the rest', async () => {
    const id = await book('2031-07-10', '2031-07-14');
    assert.equal((await call('PATCH', `/api/reservation-list/${id}`, { departureDate: '2031-07-12' })).status, 200);
    assert.deepEqual(await nightsOf(id), [['2031-07-10', 100], ['2031-07-11', 100]]);
  });

  test('moving the arrival keeps the nights that overlap and prices the new one today', async () => {
    const id = await book('2031-08-10', '2031-08-12');
    await setPrice(cheap, 130);
    try {
      assert.equal((await call('PATCH', `/api/reservation-list/${id}`, { arrivalDate: '2031-08-09' })).status, 200);
      assert.deepEqual(await nightsOf(id), [['2031-08-09', 130], ['2031-08-10', 100], ['2031-08-11', 100]]);
    } finally { await setPrice(cheap, 100); }
  });

  test('changing the room type prices every night at the new type', async () => {
    const id = await book('2031-09-10', '2031-09-12');
    assert.equal((await call('PATCH', `/api/reservation-list/${id}`, { roomType: dear.id })).status, 200);
    assert.deepEqual(await nightsOf(id), [['2031-09-10', 300], ['2031-09-11', 300]]);
  });
});

describe('cancelling', () => {
  test('keeps the nights as a record', async () => {
    const id = await book('2031-10-10', '2031-10-12');
    assert.equal((await call('PUT', `/api/reservation-list/${id}`)).status, 200);
    assert.equal((await nightsOf(id)).length, 2);
  });
});

describe('deleting a reservation', () => {
  test('takes its nights with it', async () => {
    const id = await book('2031-11-10', '2031-11-11');
    await db.delete(s.reservations).where(eq(s.reservations.id, id));
    assert.deepEqual(await nightsOf(id), []);
  });
});
