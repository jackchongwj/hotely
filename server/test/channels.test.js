// Booking.com and Agoda: connection status and importing the bookings they send.
// Creates its own user, room type and room in DATABASE_URL and removes them afterwards.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { eq, inArray, like } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs, pinNoTaxes } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');

const PORT = 5108;
const SECRET = 'channel-secret-test';
const base = `http://localhost:${PORT}`;
const surname = 'Chantest';
const startedAt = new Date();
let restoreTaxes, server, db, admin, staff, roomType, adminCookie, staffCookie;

const call = async (method, path, { body, cookie = adminCookie, headers = {} } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }), ...headers },
    body: body && JSON.stringify(body),
  });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, body: type.includes('json') ? await res.json() : await res.text() };
};

const cookieFor = (user) => `accessToken=${jwt.sign({ id: user.id, email: user.email, role: user.role }, process.env.JWT_SECRET, { expiresIn: '10m' })}`;

const removeFixtures = async () => {
  const [oldType] = await db.select().from(s.roomDetails).where(eq(s.roomDetails.name, `${surname} Suite`));
  const guestRows = await db.select().from(s.guests).where(eq(s.guests.lastName, surname));
  const guestIds = guestRows.map((g) => g.id);
  if (guestIds.length) {
    const booked = await db.select().from(s.reservations).where(inArray(s.reservations.customerId, guestIds));
    const ids = booked.map((r) => r.id);
    if (ids.length) {
      await db.delete(s.channelBookings).where(inArray(s.channelBookings.reservationId, ids));
      const invs = await db.select().from(s.invoices).where(inArray(s.invoices.reservationId, ids));
      if (invs.length) await db.delete(s.paymentLinks).where(inArray(s.paymentLinks.invoiceId, invs.map((i) => i.id)));
      await db.delete(s.invoices).where(inArray(s.invoices.reservationId, ids));
      await db.delete(s.reservations).where(inArray(s.reservations.id, ids));
    }
  }
  await db.delete(s.channelBookings).where(like(s.channelBookings.platformBookingId, 'CHT-%'));
  if (oldType) {
    const oldRooms = await db.select().from(s.rooms).where(eq(s.rooms.roomTypeId, oldType.id));
    if (oldRooms.length) await db.delete(s.rooms).where(inArray(s.rooms.id, oldRooms.map((r) => r.id)));
    await db.delete(s.roomDetails).where(eq(s.roomDetails.id, oldType.id));
  }
  await db.delete(s.guests).where(eq(s.guests.lastName, surname));
  await db.delete(s.notifications).where(like(s.notifications.message, `%${surname}%`));
  const [oldUser] = await db.select().from(s.users).where(eq(s.users.email, 'chantest@example.com'));
  if (oldUser) {
    for (const table of [s.notifications, s.activityLogs, s.refreshTokens]) await db.delete(table).where(eq(table.userId, oldUser.id));
    await db.delete(s.users).where(eq(s.users.id, oldUser.id));
  }
};

before(async () => {
  db = getDb();
  await removeFixtures();
  const hash = await bcrypt.hash('Password@123', 10);
  [staff] = await db.insert(s.users).values({ fname: 'Chan', lname: surname, email: 'chantest@example.com', role: 'User', password: hash }).returning();
  [admin] = await db.select().from(s.users).where(eq(s.users.role, 'Administrator'));
  adminCookie = cookieFor(admin);
  staffCookie = cookieFor(staff);
  [roomType] = await db.insert(s.roomDetails).values({ name: `${surname} Suite`, description: 'Test', price: 100 }).returning();
  await db.insert(s.rooms).values({ roomNumber: 99970, roomTypeId: roomType.id, roomStatus: 'Vacant' });
  restoreTaxes = await pinNoTaxes(db, s.hotelSettings);
  server = await startServer(PORT, { CHANNEL_WEBHOOK_SECRET: SECRET, BOOKINGCOM_HOTEL_ID: 'BDC-1', AGODA_PROPERTY_ID: '', PUBLIC_RATE_LIMIT_MAX: '500' });
});

after(async () => {
  await restoreTaxes?.();
  await stopServer(server);
  await new Promise((resolve) => setTimeout(resolve, 300));
  await removeFixtures();
  await forgetAnonymousLogs(db, startedAt);
  await closeDb();
});

let n = 0;
const day = (offset) => new Date(Date.UTC(2037, 2, 1 + offset)).toISOString().slice(0, 10);
// Each booking gets its own dates: the test room type has a single room.
const booking = (overrides = {}) => {
  n += 1;
  const start = n * 4;
  return {
    propertyId: 'BDC-1', bookingId: `CHT-${n}`, status: 'new',
    guest: { firstName: 'Olivia', lastName: surname, email: `olivia${n}@example.com`, phone: '+60123456789' },
    roomType: `${surname} Suite`, arrival: day(start), departure: day(start + 2), adults: 2, children: 0,
    total: 200, currency: 'MYR', prepaid: true, ...overrides,
  };
};
const send = (platform, payload, headers = { 'X-Channel-Secret': SECRET }) =>
  call('POST', `/api/channels/${platform}/bookings`, { body: payload, cookie: null, headers });

const reservationOf = async (bookingId) => {
  const [row] = await db.select().from(s.channelBookings).where(eq(s.channelBookings.platformBookingId, bookingId));
  const [reservation] = row?.reservationId ? await db.select().from(s.reservations).where(eq(s.reservations.id, row.reservationId)) : [null];
  return { row, reservation };
};

describe('connection status', () => {
  test('administrators see each platform, whether it is connected and what is missing', async () => {
    const res = await call('GET', '/api/channels');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const bdc = res.body.platforms.find((p) => p.id === 'booking-com');
    const agoda = res.body.platforms.find((p) => p.id === 'agoda');
    assert.deepEqual([bdc.name, bdc.connected, bdc.missing], ['Booking.com', true, []]);
    assert.deepEqual([agoda.name, agoda.connected, agoda.missing], ['Agoda', false, ['AGODA_PROPERTY_ID']]);
    assert.equal(bdc.bookingsUrl, `http://localhost:${PORT}/api/channels/booking-com/bookings`);
    assert.ok(!JSON.stringify(res.body).includes(SECRET), 'the shared secret is never shown');
  });

  test('only administrators can see it', async () => {
    assert.equal((await call('GET', '/api/channels', { cookie: staffCookie })).status, 403);
    assert.equal((await call('GET', '/api/channels', { cookie: null })).status, 401);
  });
});

describe('receiving bookings', () => {
  test('the platform must prove itself with the shared secret', async () => {
    assert.equal((await send('booking-com', booking(), {})).status, 401);
    assert.equal((await send('booking-com', booking(), { 'X-Channel-Secret': 'wrong' })).status, 401);
  });

  test('an unknown platform, an unconnected one and another property are all refused', async () => {
    assert.equal((await send('expedia', booking())).status, 404);
    const notConnected = await send('agoda', booking({ propertyId: 'AG-1' }));
    assert.equal(notConnected.status, 503);
    assert.match(notConnected.body.message, /not connected/i);
    assert.equal((await send('booking-com', booking({ propertyId: 'SOMEONE-ELSE' }))).status, 403);
  });

  test('a new prepaid booking becomes a guest, a reservation, an invoice and a payment owed by the platform', async () => {
    const payload = booking();
    const res = await send('booking-com', payload);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.status, 'imported');

    const { row, reservation } = await reservationOf(payload.bookingId);
    assert.equal(row.status, 'imported');
    assert.equal(reservation.bookingChannel, 'Booking.com');
    assert.equal(reservation.daysOfStay, 2);
    assert.equal(reservation.numAdults, 2);

    const [invoice] = await db.select().from(s.invoices).where(eq(s.invoices.reservationId, reservation.id));
    assert.equal(invoice.status, 'paid');
    const [payment] = await db.select().from(s.invoicePayments).where(eq(s.invoicePayments.invoiceId, invoice.id));
    assert.deepEqual([payment.method, payment.otaName, payment.reference, payment.payoutStatus, payment.amount], ['ota', 'Booking.com', payload.bookingId, 'pending', 200]);
  });

  test('the same booking delivered twice is recorded once', async () => {
    const payload = booking();
    assert.equal((await send('booking-com', payload)).body.status, 'imported');
    const again = await send('booking-com', payload);
    assert.equal(again.status, 200);
    assert.equal(again.body.status, 'duplicate');
    const rows = await db.select().from(s.channelBookings).where(eq(s.channelBookings.platformBookingId, payload.bookingId));
    assert.equal(rows.length, 1);
  });

  test('a returning guest is matched by email instead of duplicated', async () => {
    const first = booking();
    const second = booking({ guest: { ...first.guest } });
    await send('booking-com', first);
    await send('booking-com', second);
    const found = await db.select().from(s.guests).where(eq(s.guests.email, first.guest.email));
    assert.equal(found.length, 1);
  });

  test('a booking that is not prepaid arrives with the whole balance still to collect', async () => {
    const payload = booking({ prepaid: false });
    await send('booking-com', payload);
    const { reservation } = await reservationOf(payload.bookingId);
    const [invoice] = await db.select().from(s.invoices).where(eq(s.invoices.reservationId, reservation.id));
    assert.deepEqual([invoice.amountPaid, invoice.balance], [0, 200]);
  });

  test('when the platform total is lower than our rate, only what the platform collected is recorded', async () => {
    const payload = booking({ total: 150 });
    await send('booking-com', payload);
    const { reservation } = await reservationOf(payload.bookingId);
    const [invoice] = await db.select().from(s.invoices).where(eq(s.invoices.reservationId, reservation.id));
    assert.deepEqual([invoice.amountPaid, invoice.balance, invoice.status], [150, 50, 'partial']);
  });

  test('a room type we do not recognise is kept as an error for staff, not lost or half-made', async () => {
    const payload = booking({ roomType: 'Presidential Penthouse' });
    const res = await send('booking-com', payload);
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'error');
    const { row, reservation } = await reservationOf(payload.bookingId);
    assert.equal(reservation, null);
    assert.equal(row.status, 'error');
    assert.match(row.message, /Presidential Penthouse/);
    const listed = (await call('GET', '/api/channels')).body.recent.find((r) => r.platformBookingId === payload.bookingId);
    assert.equal(listed.status, 'error');
  });

  test('a booking for dates with no room left is flagged, since the hotel still has to honour it', async () => {
    const first = booking();
    await send('booking-com', first);
    const clash = booking({ arrival: first.arrival, departure: first.departure });
    const res = await send('booking-com', clash);
    assert.equal(res.body.status, 'error');
    const { row } = await reservationOf(clash.bookingId);
    assert.match(row.message, /No .* rooms available/);
  });

  test('a cancellation from the platform cancels the reservation', async () => {
    const payload = booking();
    await send('booking-com', payload);
    const res = await send('booking-com', { ...payload, status: 'cancelled' });
    assert.equal(res.body.status, 'cancelled');
    const { row, reservation } = await reservationOf(payload.bookingId);
    assert.equal(reservation.cancelled, true);
    assert.equal(row.status, 'cancelled');
  });

  test('a cancellation for a booking we never saw is noted without failing', async () => {
    const payload = booking({ status: 'cancelled' });
    const res = await send('booking-com', payload);
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'cancelled');
  });

  test('a change on the platform is held for staff to review, and the reservation is left alone', async () => {
    const payload = booking();
    await send('booking-com', payload);
    const changed = await send('booking-com', { ...payload, status: 'modified', arrival: day(300), departure: day(303) });
    assert.equal(changed.body.status, 'needs_review');
    const { row, reservation } = await reservationOf(payload.bookingId);
    assert.equal(row.status, 'needs_review');
    assert.equal(reservation.cancelled, false);
    assert.equal(new Date(reservation.arrivalDate).toISOString().slice(0, 10), payload.arrival);
  });

  test('an incomplete booking is rejected with what is wrong', async () => {
    const res = await send('booking-com', { ...booking(), arrival: 'not-a-date' });
    assert.equal(res.status, 400);
    assert.match(res.body.message, /arrival/i);
    assert.equal((await send('booking-com', { ...booking(), guest: {} })).status, 400);
    assert.equal((await send('booking-com', { ...booking(), departure: day(-5) })).status, 400);
  });

  test('every outcome shows in the recent activity list', async () => {
    const res = await call('GET', '/api/channels');
    assert.ok(res.body.recent.length > 5);
    assert.ok(res.body.recent.every((r) => r.platformBookingId && r.status && r.platformName));
  });
});
