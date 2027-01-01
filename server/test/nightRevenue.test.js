// Revenue belongs to the night it was earned: a night counts once the guest has checked in and the night has come,
// at the rate that night was booked at. Creates its own guest, room type and stays and removes them afterwards.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { eq, inArray, like } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');
const { getBusinessDate } = await import('../services/businessDate.service.js');

const PORT = 5120;
const startedAt = new Date();
const surname = 'Nightrev';
const shift = (key, n) => new Date(Date.parse(`${key}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
let server, db, guest, type, cookie, today, yesterday, tomorrow;

const get = async (path) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, { headers: { Cookie: cookie } });
  assert.equal(res.status, 200, path);
  return res.json();
};
const readings = async () => ({
  daily: (await get('/api/dashboard/getDailyRevenue')).revenue,
  weekly: Object.fromEntries((await get('/api/dashboard/getWeeklyRevenue')).days.map((d) => [d.date, d.revenue])),
  billing: (await get('/api/reservation-list/summary')).todayRevenue,
  trend: Object.fromEntries((await get('/api/analytics/revenue-trend?period=30d')).trend.map((d) => [d.date, d.revenue])),
  kpis: await get('/api/analytics/kpis?period=30d'),
  monthly: Object.fromEntries((await get('/api/analytics/monthly')).summary.map((m) => [m.month, m])),
});

const stay = async (code, nights, flags = {}) => {
  const dates = Object.keys(nights).sort();
  const [r] = await db.insert(s.reservations).values({
    reservationId: code, customerId: guest.id, numAdults: 1, numChildren: 0, roomTypeId: type.id, bookingChannel: 'Phone',
    arrivalDate: new Date(`${dates[0]}T00:00:00Z`), departureDate: new Date(`${shift(dates.at(-1), 1)}T00:00:00Z`), daysOfStay: dates.length, ...flags,
  }).returning();
  await db.insert(s.reservationNights).values(dates.map((stayDate) => ({ reservationId: r.id, stayDate, rate: nights[stayDate] })));
  return r;
};

const removeFixtures = async () => {
  const types = await db.select().from(s.roomDetails).where(like(s.roomDetails.name, `${surname}%`));
  if (types.length) {
    const ids = types.map((t) => t.id);
    await db.delete(s.reservations).where(inArray(s.reservations.roomTypeId, ids));
    await db.delete(s.roomDetails).where(inArray(s.roomDetails.id, ids));
  }
  await db.delete(s.guests).where(eq(s.guests.lastName, surname));
};

before(async () => {
  db = getDb();
  await removeFixtures();
  today = await getBusinessDate(); yesterday = shift(today, -1); tomorrow = shift(today, 1);
  const [admin] = await db.select().from(s.users).where(eq(s.users.role, 'Administrator'));
  cookie = `accessToken=${jwt.sign({ id: admin.id, email: admin.email, role: admin.role }, process.env.JWT_SECRET, { expiresIn: '10m' })}`;
  [guest] = await db.insert(s.guests).values({
    customerId: 'CNREV', firstName: 'Night', lastName: surname, phone: '0100000010', email: 'nightrev@example.com',
    identification: 'NV-1', dateOfBirth: new Date('1990-01-01'), nationality: 'Malaysia', address: 'Test',
  }).returning();
  [type] = await db.insert(s.roomDetails).values({ name: `${surname} Room`, description: 'Test', price: 9999 }).returning();
  server = await startServer(PORT);
});

after(async () => {
  if (server) await stopServer(server);
  await new Promise((resolve) => setTimeout(resolve, 500));
  await removeFixtures();
  await forgetAnonymousLogs(db, startedAt);
  await closeDb();
});

describe('revenue by night', () => {
  let before, after;

  test('only nights that have happened to a guest who checked in are revenue', async () => {
    before = await readings();
    await stay('NV-A', { [yesterday]: 100, [today]: 120, [tomorrow]: 140 }, { checkedIn: true });   // in house: yesterday and today are earned
    await stay('NV-B', { [today]: 777, [tomorrow]: 888 });                                          // not arrived yet
    await stay('NV-C', { [yesterday]: 555, [today]: 666 }, { checkedIn: true, cancelled: true });  // cancelled
    after = await readings();

    assert.equal(after.daily - before.daily, 120, 'dashboard today');
    assert.equal(after.billing - before.billing, 120, 'billing today');
    assert.equal(after.weekly[today] - before.weekly[today], 120, 'weekly chart today');
    assert.equal(after.weekly[yesterday] - before.weekly[yesterday], 100, 'weekly chart yesterday');
    assert.equal(after.weekly[tomorrow], undefined, 'the chart ends today');
  });

  test('analytics put each night on its own day, month and KPI', async () => {
    assert.equal(after.trend[today] - before.trend[today], 120);
    assert.equal(after.trend[yesterday] - before.trend[yesterday], 100);
    assert.equal(after.kpis.totalRevenue - before.kpis.totalRevenue, 220);
    assert.equal(after.kpis.totalNights - before.kpis.totalNights, 2);

    const expected = {};
    for (const [day, rate] of [[yesterday, 100], [today, 120]]) expected[day.slice(0, 7)] = (expected[day.slice(0, 7)] ?? 0) + rate;
    for (const [month, revenue] of Object.entries(expected)) {
      assert.equal(after.monthly[month].revenue - (before.monthly[month]?.revenue ?? 0), revenue, month);
    }
  });

  test('changing the room price changes none of it', async () => {
    await db.update(s.roomDetails).set({ price: 1 }).where(eq(s.roomDetails.id, type.id));
    const repriced = await readings();
    assert.deepEqual(repriced.weekly, after.weekly);
    assert.equal(repriced.daily, after.daily);
    assert.equal(repriced.kpis.totalRevenue, after.kpis.totalRevenue);
  });
});

describe('what a stay is worth overall', () => {
  test('revenue by room type and by channel use the whole booking, cancelled ones left out', async () => {
    const { breakdown } = await get('/api/analytics/revenue-by-type');
    const row = breakdown.find((r) => r.name === type.name);
    assert.equal(row.revenue, 360 + 1665, 'NV-A (100+120+140) plus NV-B (777+888)');
    assert.equal(row.count, 2);
  });
});
