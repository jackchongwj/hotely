// Totals shown on Billing, the dashboard and Inventory come from the server, so they cover every row,
// not just the first page a browser happened to ask for.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { and, eq, sql } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');
const { addDaysKey } = await import('../utils/stayNights.js');
const { getBusinessDate } = await import('../services/businessDate.service.js');

const PORT = 5101;
const base = `http://localhost:${PORT}`;
const startedAt = new Date();
let server, cookie;

const get = async (path) => {
  const res = await fetch(base + path, { headers: { Cookie: cookie } });
  return { status: res.status, body: await res.json() };
};
const ok = async (path) => {
  const { status, body } = await get(path);
  assert.equal(status, 200, path);
  return body;
};
// Every reservation, read page by page the way a browser would have to.
const allReservations = async () => {
  const out = [];
  for (let page = 1; ; page++) {
    const { reservations, pages } = await ok(`/api/reservation-list?page=${page}&limit=200`);
    out.push(...reservations);
    if (page >= pages) return out;
  }
};
const total = (r) => r.roomCharge;
// Room revenue earned on a day: its nights, at the rate they were booked at, for guests who checked in.
const earnedOn = async (date) => {
  const [row] = await getDb().select({ revenue: sql`coalesce(sum(${s.reservationNights.rate}), 0)`.mapWith(Number) })
    .from(s.reservationNights).innerJoin(s.reservations, eq(s.reservationNights.reservationId, s.reservations.id))
    .where(and(eq(s.reservationNights.stayDate, date), eq(s.reservations.checkedIn, true), eq(s.reservations.cancelled, false)));
  return Math.round(row.revenue * 100) / 100;
};
const dayKey = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

before(async () => {
  const db = getDb();
  const [admin] = await db.select().from(s.users).where(eq(s.users.role, 'Administrator'));
  cookie = `accessToken=${jwt.sign({ id: admin.id, email: admin.email }, process.env.JWT_SECRET, { expiresIn: '5m' })}`;
  server = await startServer(PORT);
});

after(async () => {
  if (server) await stopServer(server);
  await new Promise((resolve) => setTimeout(resolve, 300));
  await forgetAnonymousLogs(getDb(), startedAt);
  await closeDb();
});

test('billing totals add up every reservation, not one page of them', async () => {
  const all = await allReservations();
  const done = all.filter((r) => r.checkedOut);
  const expected = {
    totalRevenue: done.reduce((sum, r) => sum + total(r), 0),
    todayRevenue: await earnedOn(await getBusinessDate()),
    pending: all.filter((r) => !r.checkedIn && !r.cancelled).reduce((sum, r) => sum + total(r), 0),
  };
  const got = await ok('/api/reservation-list/summary');
  assert.deepEqual(got, expected);
  assert.ok(got.totalRevenue > 0 && got.pending > 0, 'the seed has money in both buckets');
});

test("today's arrivals are the ones still to check in, earliest first, with the full count", async () => {
  const all = await allReservations();
  const businessDate = await getBusinessDate();
  const due = all.filter((r) => dayKey(r.arrivalDate) === businessDate && !r.checkedIn && !r.cancelled);
  const got = await ok('/api/reservation-list/arrivals-today');
  assert.equal(got.count, due.length);
  assert.ok(got.reservations.length <= 5);
  assert.equal(got.reservations.length, Math.min(5, due.length));
  for (const r of got.reservations) assert.ok(due.some((d) => d._id === r._id));
  assert.ok(got.reservations.every((r) => r.customerId?.firstName && r.roomType?.name), 'guest and room type come with it');
});

test('the weekly revenue chart covers seven days ending today and counts each night on its own day', async () => {
  const got = (await ok('/api/dashboard/getWeeklyRevenue')).days;
  assert.equal(got.length, 7);
  const businessDate = await getBusinessDate();
  assert.equal(got[6].date, businessDate);
  assert.equal(got[0].date, addDaysKey(businessDate, -6));
  for (const day of got) assert.equal(day.revenue, await earnedOn(day.date), day.date);
  assert.ok(got.some((d) => d.revenue > 0), 'the seed has revenue this week');
});

test('inventory counts cover every item and list every type', async () => {
  const { inventory } = await ok('/api/inventory?page=1&limit=200');
  const got = await ok('/api/inventory/summary');
  assert.equal(got.total, inventory.length);
  assert.equal(got.critical, inventory.filter((i) => i.amount <= 10).length);
  assert.equal(got.low, inventory.filter((i) => i.amount > 10 && i.amount <= 30).length);
  assert.equal(got.inStock, inventory.filter((i) => i.amount > 30).length);
  assert.deepEqual(got.types, [...new Set(inventory.map((i) => i.type))].sort());
  assert.equal(got.critical + got.low + got.inStock, got.total);
});

test('maintenance paging is clamped like every other list', async () => {
  const huge = await ok('/api/maintenance?limit=100000');
  assert.ok(huge.tickets.length <= 100, 'limit is capped');
  const junk = await get('/api/maintenance?limit=abc&page=xyz');
  assert.equal(junk.status, 200);
  assert.equal(junk.body.page, 1);
  const negative = await get('/api/maintenance?page=-4&limit=-2');
  assert.equal(negative.status, 200);
  assert.equal(negative.body.page, 1);
  assert.ok(negative.body.tickets.length >= 0);
});
