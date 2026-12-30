// The business date is the day the front desk is working on. Everything that said "today" follows it instead of the server clock.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { eq, inArray, like } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');
const { hotelToday, addDaysKey } = await import('../utils/stayNights.js');
const { getBusinessDate, setBusinessDate } = await import('../services/businessDate.service.js');

const PORT = 5124;
const startedAt = new Date();
const surname = 'Bizdate';
let server, db, guest, type, cookie, saved;

const get = async (path) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, { headers: { Cookie: cookie } });
  assert.equal(res.status, 200, path);
  return res.json();
};
const arrival = async (code, key) => (await db.insert(s.reservations).values({
  reservationId: code, customerId: guest.id, numAdults: 1, numChildren: 0, roomTypeId: type.id, bookingChannel: 'Phone',
  arrivalDate: new Date(`${key}T00:00:00Z`), departureDate: new Date(`${addDaysKey(key, 1)}T00:00:00Z`), daysOfStay: 1,
}).returning())[0];

const removeFixtures = async () => {
  const types = await db.select().from(s.roomDetails).where(like(s.roomDetails.name, `${surname}%`));
  if (types.length) {
    await db.delete(s.reservations).where(inArray(s.reservations.roomTypeId, types.map((t) => t.id)));
    await db.delete(s.roomDetails).where(inArray(s.roomDetails.id, types.map((t) => t.id)));
  }
  await db.delete(s.guests).where(eq(s.guests.lastName, surname));
};

before(async () => {
  db = getDb();
  await removeFixtures();
  [{ businessDate: saved }] = await db.select({ businessDate: s.hotelSettings.businessDate }).from(s.hotelSettings);
  const [admin] = await db.select().from(s.users).where(eq(s.users.role, 'Administrator'));
  cookie = `accessToken=${jwt.sign({ id: admin.id, email: admin.email, role: admin.role }, process.env.JWT_SECRET, { expiresIn: '10m' })}`;
  [guest] = await db.insert(s.guests).values({ customerId: 'CBIZD', firstName: 'Biz', lastName: surname, phone: '0100000013', email: 'bizdate@example.com', identification: 'BD-1', dateOfBirth: new Date('1990-01-01'), nationality: 'Malaysia', address: 'Test' }).returning();
  [type] = await db.insert(s.roomDetails).values({ name: `${surname} Room`, description: 'Test', price: 100 }).returning();
  server = await startServer(PORT);
});

after(async () => {
  if (server) await stopServer(server);
  await new Promise((resolve) => setTimeout(resolve, 500));
  await removeFixtures();
  await db.update(s.hotelSettings).set({ businessDate: saved });
  await forgetAnonymousLogs(db, startedAt);
  await closeDb();
});

describe('the service', () => {
  test('starts at the hotel\'s today and remembers it', async () => {
    await db.update(s.hotelSettings).set({ businessDate: null });
    assert.equal(await getBusinessDate(), hotelToday());
    const [row] = await db.select().from(s.hotelSettings);
    assert.equal(row.businessDate, hotelToday());
  });

  test('returns the stored date, and can be moved', async () => {
    await setBusinessDate('2031-02-03');
    assert.equal(await getBusinessDate(), '2031-02-03');
    await setBusinessDate(hotelToday());
    assert.equal(await getBusinessDate(), hotelToday());
  });

  test('refuses something that is not a date', async () => {
    await assert.rejects(() => setBusinessDate('soon'), /date/i);
  });
});

describe('what follows the business date', () => {
  test('arrivals due are those arriving on the business date, not the calendar day', async () => {
    const today = hotelToday();
    const yesterday = addDaysKey(today, -1);
    await arrival('RBD01', yesterday);
    await arrival('RBD02', today);
    await setBusinessDate(yesterday);
    const onYesterday = await get('/api/reservation-list/arrivals-today');
    assert.deepEqual(onYesterday.reservations.filter((r) => r.reservationId.startsWith('RBD')).map((r) => r.reservationId), ['RBD01']);
    await setBusinessDate(today);
    const onToday = await get('/api/reservation-list/arrivals-today');
    assert.deepEqual(onToday.reservations.filter((r) => r.reservationId.startsWith('RBD')).map((r) => r.reservationId), ['RBD02']);
  });

  test('the weekly revenue chart ends on the business date', async () => {
    const yesterday = addDaysKey(hotelToday(), -1);
    await setBusinessDate(yesterday);
    const { days } = await get('/api/dashboard/getWeeklyRevenue');
    assert.equal(days.at(-1).date, yesterday);
    assert.equal(days.length, 7);
  });

  test('revenue is not counted for a night after the business date', async () => {
    const today = hotelToday();
    const yesterday = addDaysKey(today, -1);
    await setBusinessDate(yesterday);
    const trend = async () => Object.fromEntries((await get('/api/analytics/revenue-trend?period=30d')).trend.map((d) => [d.date, d.revenue]));
    const before = await trend();
    const [r] = await db.insert(s.reservations).values({
      reservationId: 'RBD03', customerId: guest.id, numAdults: 1, numChildren: 0, roomTypeId: type.id, bookingChannel: 'Phone', checkedIn: true,
      arrivalDate: new Date(`${yesterday}T00:00:00Z`), departureDate: new Date(`${addDaysKey(today, 1)}T00:00:00Z`), daysOfStay: 2,
    }).returning();
    await db.insert(s.reservationNights).values([yesterday, today].map((stayDate) => ({ reservationId: r.id, stayDate, rate: 100 })));
    const after = await trend();
    assert.equal(after[yesterday] - before[yesterday], 100);
    assert.equal(after[today] ?? 0, before[today] ?? 0, 'tonight is not earned while the business date is yesterday');
    await setBusinessDate(today);
    assert.ok((await trend())[today] >= 100, 'it counts once the business date reaches it');
  });
});
