// Sign-in, reservation and invoice tests. They create their own user, guest,
// room type and room in DATABASE_URL and remove them afterwards.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { eq, inArray, like, ne } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs, pinNoTaxes } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');

const PORT = 5096;
const base = `http://localhost:${PORT}`;
const password = 'Password@123';
const email = 'flows-test@example.com';
const surname = 'Flowstest';
const startedAt = new Date();
let restoreTaxes, server, db, user, guest, roomType, room, cookies, adminCookie;

const call = async (method, path, { body, cookie = cookies } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
    body: body && JSON.stringify(body),
  });
  const type = res.headers.get('content-type') ?? '';
  return {
    status: res.status,
    cookies: res.headers.getSetCookie().map((c) => c.split(';')[0]),
    body: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()),
  };
};

const removeFixtures = async () => {
  const [oldUser] = await db.select().from(s.users).where(eq(s.users.email, email));
  const [oldType] = await db.select().from(s.roomDetails).where(eq(s.roomDetails.name, `${surname} Suite`));
  if (oldType) {
    const booked = await db.select().from(s.reservations).where(eq(s.reservations.roomTypeId, oldType.id));
    const ids = booked.map((r) => r.id);
    const oldRooms = await db.select().from(s.rooms).where(eq(s.rooms.roomTypeId, oldType.id));
    const roomIds = oldRooms.map((r) => r.id);
    if (roomIds.length) {
      await db.update(s.rooms).set({ currentReservationId: null }).where(inArray(s.rooms.id, roomIds));
      await db.delete(s.housekeeping).where(inArray(s.housekeeping.roomId, roomIds));
    }
    if (ids.length) {
      await db.delete(s.invoices).where(inArray(s.invoices.reservationId, ids));
      await db.delete(s.reservations).where(inArray(s.reservations.id, ids));
    }
    if (roomIds.length) await db.delete(s.rooms).where(inArray(s.rooms.id, roomIds));
    await db.delete(s.roomDetails).where(eq(s.roomDetails.id, oldType.id));
  }
  const [annex] = await db.select().from(s.roomDetails).where(eq(s.roomDetails.name, `${surname} Annex`));
  if (annex) {
    await db.delete(s.rooms).where(eq(s.rooms.roomTypeId, annex.id));
    await db.delete(s.roomDetails).where(eq(s.roomDetails.id, annex.id));
  }
  await db.delete(s.guests).where(eq(s.guests.lastName, surname));
  await db.delete(s.notifications).where(like(s.notifications.message, `%${surname}%`));
  if (oldUser) {
    for (const table of [s.notifications, s.activityLogs, s.refreshTokens]) {
      await db.delete(table).where(eq(table.userId, oldUser.id));
    }
    await db.delete(s.approvalRequests).where(eq(s.approvalRequests.requestedById, oldUser.id));
    await db.delete(s.users).where(eq(s.users.id, oldUser.id));
  }
};

before(async () => {
  db = getDb();
  await removeFixtures();
  [user] = await db.insert(s.users).values({ fname: 'Test', lname: surname, email, role: 'User', password: await bcrypt.hash(password, 10) }).returning();
  [guest] = await db.insert(s.guests).values({
    customerId: 'CTEST', firstName: 'Test', lastName: surname, phone: '0100000000', email: 'guest-test@example.com',
    identification: 'TEST-1', dateOfBirth: new Date('1990-01-01'), nationality: 'Malaysia', address: 'Test',
  }).returning();
  [roomType] = await db.insert(s.roomDetails).values({ name: `${surname} Suite`, description: 'Test', price: 100 }).returning();
  [room] = await db.insert(s.rooms).values({ roomNumber: 99999, roomTypeId: roomType.id, roomStatus: 'Vacant' }).returning();
  const [admin] = await db.select().from(s.users).where(eq(s.users.role, 'Administrator'));
  adminCookie = `accessToken=${jwt.sign({ id: admin.id, email: admin.email }, process.env.JWT_SECRET, { expiresIn: '5m' })}`;
  restoreTaxes = await pinNoTaxes(db, s.hotelSettings);
  server = await startServer(PORT);
});

after(async () => {
  await restoreTaxes?.();
  if (server) await stopServer(server);
  // Activity logging and notifications are fire-and-forget; let them finish.
  await new Promise((resolve) => setTimeout(resolve, 500));
  await removeFixtures();
  await forgetAnonymousLogs(getDb(), startedAt);
  await closeDb();
});

describe('sign-in', () => {
  test('a wrong password is refused and no cookies are set', async () => {
    const res = await call('POST', '/auth/login', { body: { email, password: 'wrong-password' }, cookie: null });
    assert.equal(res.status, 400);
    assert.deepEqual(res.cookies, []);
  });

  test('the right password signs in and opens protected routes', async () => {
    const res = await call('POST', '/auth/login', { body: { email, password }, cookie: null });
    assert.equal(res.status, 200);
    cookies = res.cookies.join('; ');
    assert.equal((await call('GET', '/api/reservation-list')).status, 200);
    assert.equal((await call('GET', '/api/reservation-list', { cookie: null })).status, 401);
  });

  test('a session with only the refresh cookie is restored with the user', async () => {
    const refreshOnly = cookies.split('; ').find((c) => c.startsWith('refreshToken='));
    const res = await call('GET', '/auth/validate', { cookie: refreshOnly });
    assert.equal(res.status, 200);
    assert.equal(res.body.user?.email, email);
    const restored = res.cookies.find((c) => c.startsWith('accessToken='));
    assert.equal((await call('GET', '/api/reservation-list', { cookie: restored })).status, 200);
  });
});

const stay = (arrivalDate, departureDate) => ({
  customerId: 'CTEST', roomType: roomType.id, arrivalDate, departureDate,
  numAdults: 2, numChildren: 0, daysOfStay: 2, bookingChannel: 'Walk-in',
});
let reservation;

describe('reservations', () => {
  test('a booking is created for a guest', async () => {
    const res = await call('POST', '/api/reservation-list', { body: stay('2031-03-01', '2031-03-03') });
    assert.equal(res.status, 201);
    reservation = res.body.reservation;
    assert.match(reservation.reservationId, /^R\d{4,}$/);
    assert.equal(reservation.customerId.customerId, 'CTEST');
  });

  test('an overlapping booking is refused when every room of the type is taken', async () => {
    const res = await call('POST', '/api/reservation-list', { body: stay('2031-03-02', '2031-03-04') });
    assert.equal(res.status, 409);
  });

  test('a booking can reserve a specific room of the type', async () => {
    const [second] = await db.insert(s.rooms).values({ roomNumber: 99998, roomTypeId: roomType.id, roomStatus: 'Vacant' }).returning();
    const res = await call('POST', '/api/reservation-list', { body: { ...stay('2032-01-01', '2032-01-03'), roomId: second.id } });
    assert.equal(res.status, 201);
    const [row] = await db.select().from(s.reservations).where(eq(s.reservations.id, res.body.reservation._id));
    assert.equal(row.roomId, second.id);
  });

  test('a room already reserved for overlapping dates is refused', async () => {
    const [second] = await db.select().from(s.rooms).where(eq(s.rooms.roomNumber, 99998));
    const res = await call('POST', '/api/reservation-list', { body: { ...stay('2032-01-02', '2032-01-04'), roomId: second.id } });
    assert.equal(res.status, 409);
  });

  test('a room of a different type is refused', async () => {
    const [other] = await db.select().from(s.rooms).where(ne(s.rooms.roomTypeId, roomType.id)).limit(1);
    const res = await call('POST', '/api/reservation-list', { body: { ...stay('2033-01-01', '2033-01-03'), roomId: other.id } });
    assert.equal(res.status, 422);
  });

  test('check-in occupies the room and check-out frees it', async () => {
    const roomStatus = async () => (await db.select().from(s.rooms).where(eq(s.rooms.id, room.id)))[0].roomStatus;
    assert.equal((await call('PUT', `/api/reservation-list/${reservation._id}/check-in`, { body: { roomId: room.id } })).status, 200);
    assert.equal(await roomStatus(), 'Occupied');
    assert.equal((await call('PUT', `/api/reservation-list/${reservation._id}/check-out`)).status, 200);
    assert.equal(await roomStatus(), 'Vacant');
  });
});

describe('check-in and check-out rules', () => {
  const book = async (from, to, extra = {}) => (await call('POST', '/api/reservation-list', { body: { ...stay(from, to), ...extra } })).body.reservation;
  const checkIn = (r, roomId) => call('PUT', `/api/reservation-list/${r._id}/check-in`, { body: { roomId } });
  const checkOut = (r, body) => call('PUT', `/api/reservation-list/${r._id}/check-out`, { body });
  const newRoom = async (roomNumber, roomStatus = 'Vacant') => (await db.insert(s.rooms).values({ roomNumber, roomTypeId: roomType.id, roomStatus }).returning())[0];

  test('a cancelled reservation cannot be checked in', async () => {
    const r = await book('2034-01-01', '2034-01-03');
    await db.update(s.reservations).set({ cancelled: true }).where(eq(s.reservations.id, r._id));
    const res = await checkIn(r, room.id);
    assert.equal(res.status, 409);
    assert.match(res.body.error, /cancelled/i);
    assert.equal((await db.select().from(s.rooms).where(eq(s.rooms.id, room.id)))[0].roomStatus, 'Vacant');
  });

  test('a guest who is already checked in cannot be checked in again', async () => {
    const r = await book('2034-02-01', '2034-02-03');
    const spare = await newRoom(99991);
    assert.equal((await checkIn(r, room.id)).status, 200);
    const again = await checkIn(r, spare.id);
    assert.equal(again.status, 409);
    assert.equal((await db.select().from(s.rooms).where(eq(s.rooms.id, spare.id)))[0].roomStatus, 'Vacant');
    assert.equal((await checkOut(r)).status, 200);
  });

  test('an occupied room, or one that is not available, is refused', async () => {
    const first = await book('2034-03-01', '2034-03-03');
    const second = await book('2034-03-01', '2034-03-03');
    assert.equal((await checkIn(first, room.id)).status, 200);
    const taken = await checkIn(second, room.id);
    assert.equal(taken.status, 409);
    assert.match(taken.body.error, /not vacant|occupied/i);
    const broken = await newRoom(99992, 'Maintenance');
    assert.equal((await checkIn(second, broken.id)).status, 409);
    assert.equal((await checkOut(first)).status, 200);
  });

  test('a room of a different type, or a missing room, is refused', async () => {
    const r = await book('2034-04-01', '2034-04-03');
    const [annex] = await db.insert(s.roomDetails).values({ name: `${surname} Annex`, description: 'Test', price: 50 }).returning();
    const [elsewhere] = await db.insert(s.rooms).values({ roomNumber: 99993, roomTypeId: annex.id, roomStatus: 'Vacant' }).returning();
    assert.equal((await checkIn(r, elsewhere.id)).status, 422);
    assert.equal((await db.select().from(s.rooms).where(eq(s.rooms.id, elsewhere.id)))[0].roomStatus, 'Vacant');
    assert.equal((await checkIn(r, undefined)).status, 400);
    assert.equal((await checkIn(r, '00000000-0000-0000-0000-000000000000')).status, 404);
    assert.equal((await call('PUT', '/api/reservation-list/00000000-0000-0000-0000-000000000000/check-in', { body: { roomId: room.id } })).status, 404);
  });

  test('check-out needs a guest who is checked in, and only works once', async () => {
    const r = await book('2034-05-01', '2034-05-03');
    assert.equal((await checkOut(r)).status, 409);
    assert.equal((await checkIn(r, room.id)).status, 200);
    assert.equal((await checkOut(r)).status, 200);
    assert.equal((await checkOut(r)).status, 409);
  });

  test('check-out stops on an unpaid balance unless staff say to go ahead', async () => {
    const r = await book('2034-06-01', '2034-06-03');
    assert.equal((await checkIn(r, room.id)).status, 200);
    const invoice = (await call('GET', `/api/invoices/reservation/${r._id}`)).body.invoice;
    const blocked = await checkOut(r);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.balance, invoice.total);
    assert.equal(blocked.body.code, 'UNPAID_BALANCE');
    assert.equal((await db.select().from(s.rooms).where(eq(s.rooms.id, room.id)))[0].roomStatus, 'Occupied');
    assert.equal((await checkOut(r, { allowUnpaid: true })).status, 200);
    assert.equal((await db.select().from(s.rooms).where(eq(s.rooms.id, room.id)))[0].roomStatus, 'Vacant');
  });

  test('check-out goes straight through once the invoice is paid', async () => {
    const r = await book('2034-07-01', '2034-07-03');
    assert.equal((await checkIn(r, room.id)).status, 200);
    const invoice = (await call('GET', `/api/invoices/reservation/${r._id}`)).body.invoice;
    await call('POST', `/api/invoices/${invoice._id}/payment`, { body: { method: 'cash', amount: invoice.total }, cookie: adminCookie });
    assert.equal((await checkOut(r)).status, 200);
  });
});

let invoice;

describe('invoices', () => {
  test('an invoice is made once, priced from the nights stayed', async () => {
    const first = await call('GET', `/api/invoices/reservation/${reservation._id}`);
    assert.equal(first.status, 201);
    invoice = first.body.invoice;
    assert.equal(invoice.subtotal, 200);
    assert.equal(invoice.total, +(200 + invoice.taxAmount).toFixed(2));
    assert.equal(invoice.balance, invoice.total);
    const again = await call('GET', `/api/invoices/reservation/${reservation._id}`);
    assert.equal(again.body.invoice._id, invoice._id);
  });

  test('a payment amount that is not a number is refused', async () => {
    const res = await call('POST', `/api/invoices/${invoice._id}/payment`, { body: { method: 'cash', amount: 'abc' }, cookie: adminCookie });
    assert.equal(res.status, 400);
    const [row] = await db.select().from(s.invoices).where(eq(s.invoices.id, invoice._id));
    assert.equal(row.balance, invoice.total);
  });

  test('a part payment then the rest marks the invoice paid', async () => {
    // Undo anything a previous test recorded, so this one stands alone.
    await db.delete(s.invoicePayments).where(eq(s.invoicePayments.invoiceId, invoice._id));
    await db.update(s.invoices).set({ amountPaid: 0, balance: invoice.total, status: 'draft' }).where(eq(s.invoices.id, invoice._id));

    const part = await call('POST', `/api/invoices/${invoice._id}/payment`, { body: { method: 'cash', amount: 50 }, cookie: adminCookie });
    assert.equal(part.body.invoice.status, 'partial');
    const rest = await call('POST', `/api/invoices/${invoice._id}/payment`, { body: { method: 'card', amount: 999999, approvalCode: 'FLOW1', cardLast4: '4242' }, cookie: adminCookie });
    assert.equal(rest.body.invoice.status, 'paid');
    assert.equal(rest.body.invoice.amountPaid, invoice.total);
    assert.equal(rest.body.invoice.balance, 0);
  });

  test('the invoice downloads as a PDF', async () => {
    const res = await call('GET', `/api/invoices/${invoice._id}/pdf`);
    assert.equal(res.status, 200);
    assert.equal(res.body.subarray(0, 4).toString(), '%PDF');
  });
});
