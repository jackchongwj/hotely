// How many rooms the hotel can sell: deleted rooms and rooms that are Out Of Order are not inventory.
// Creates its own guest, room type and rooms in DATABASE_URL and removes them afterwards.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { and, eq, inArray, like, ne, count } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');

const PORT = 5113;
const startedAt = new Date();
const surname = 'Roomcount';
let server, db, guest, roomType, cookie;

const call = async (method, path, body) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};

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
  [guest] = await db.insert(s.guests).values({
    customerId: 'CRMCNT', firstName: 'Room', lastName: surname, phone: '0100000004', email: 'roomcount@example.com',
    identification: 'RC-1', dateOfBirth: new Date('1990-01-01'), nationality: 'Malaysia', address: 'Test',
  }).returning();
  [roomType] = await db.insert(s.roomDetails).values({ name: `${surname} Suite`, description: 'Test', price: 100 }).returning();
  await db.insert(s.rooms).values([
    { roomNumber: 99971, roomTypeId: roomType.id, roomStatus: 'Vacant' },
    { roomNumber: 99972, roomTypeId: roomType.id, roomStatus: 'Vacant' },
    { roomNumber: 99973, roomTypeId: roomType.id, roomStatus: 'Maintenance' },   // short-term: still part of inventory
    { roomNumber: 99974, roomTypeId: roomType.id, roomStatus: 'Vacant', isDeleted: true },
    { roomNumber: 99975, roomTypeId: roomType.id, roomStatus: 'Out Of Order' },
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

const inventory = async () => {
  const [{ total }] = await db.select({ total: count() }).from(s.rooms).where(and(eq(s.rooms.isDeleted, false), ne(s.rooms.roomStatus, 'Out Of Order')));
  const [{ occupied }] = await db.select({ occupied: count() }).from(s.rooms).where(and(eq(s.rooms.isDeleted, false), eq(s.rooms.roomStatus, 'Occupied')));
  return { total, occupied };
};

const stay = { customerId: 'CRMCNT', arrivalDate: '2032-05-01', departureDate: '2032-05-03', numAdults: 2, numChildren: 0, daysOfStay: 2, bookingChannel: 'Walk-in' };

describe('what can be sold', () => {
  test('a room type sells out at its sellable rooms, not at every row in the rooms table', async () => {
    for (let i = 0; i < 3; i++) {
      const ok = await call('POST', '/api/reservation-list', { ...stay, roomType: roomType.id });
      assert.equal(ok.status, 201, `booking ${i + 1} of 3 should succeed`);
    }
    const full = await call('POST', '/api/reservation-list', { ...stay, roomType: roomType.id });
    assert.equal(full.status, 409);
    assert.match(full.body.message, /\(3\/3 booked\)/);
  });
});

describe('the totals management reads', () => {
  test('the dashboard counts only inventory rooms', async () => {
    const want = await inventory();
    const { body } = await call('GET', '/api/dashboard/getOccupancy');
    assert.equal(body.total, want.total);
    assert.equal(body.occupied, want.occupied);
  });

  test('analytics KPIs and the occupancy trend use the same total', async () => {
    const want = await inventory();
    assert.equal((await call('GET', '/api/analytics/kpis')).body.totalRooms, want.total);
    assert.equal((await call('GET', '/api/analytics/occupancy-trend')).body.trend.at(-1).total, want.total);
  });
});
