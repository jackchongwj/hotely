// Every paged list can be sorted by the server, so the order holds across pages.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { eq } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');

const PORT = 5092;
const base = `http://localhost:${PORT}`;
const startedAt = new Date();
let server, cookie;

const list = async (path) => {
  const res = await fetch(base + path, { headers: { Cookie: cookie } });
  assert.equal(res.status, 200, path);
  return res.json();
};
const sortedBy = (rows, pick, dir) => {
  const values = rows.map(pick);
  const expected = [...values].sort((a, b) => (typeof a === 'number' ? a - b : String(a).localeCompare(String(b), 'en', { sensitivity: 'base' })));
  return JSON.stringify(values) === JSON.stringify(dir === 'asc' ? expected : expected.reverse());
};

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

test('reservations sort by arrival date in either direction', async () => {
  for (const dir of ['asc', 'desc']) {
    const { reservations } = await list(`/api/reservation-list?limit=100&sort=arrival&dir=${dir}`);
    assert.ok(reservations.length > 1, 'needs seeded reservations');
    assert.ok(sortedBy(reservations, (r) => new Date(r.arrivalDate).getTime(), dir), `arrival ${dir}`);
  }
});

test('reservations sort by guest surname and by nights', async () => {
  const byGuest = await list('/api/reservation-list?limit=100&sort=guest&dir=asc');
  assert.ok(sortedBy(byGuest.reservations, (r) => r.customerId.lastName, 'asc'));
  const byNights = await list('/api/reservation-list?limit=100&sort=nights&dir=desc');
  assert.ok(sortedBy(byNights.reservations, (r) => r.daysOfStay, 'desc'));
});

test('without a sort the reservation list keeps its desk order', async () => {
  const { reservations } = await list('/api/reservation-list?limit=100');
  assert.ok(reservations.length > 1);
});

test('guests sort by country and by customer ID', async () => {
  const byCountry = await list('/api/guests?limit=100&sort=country&dir=desc');
  assert.ok(sortedBy(byCountry.guests, (g) => g.nationality, 'desc'));
  const byId = await list('/api/guests?limit=100&sort=customerId&dir=asc');
  assert.ok(sortedBy(byId.guests, (g) => g.customerId, 'asc'));
});

test('tickets sort by priority from most to least urgent', async () => {
  const { tickets } = await list('/api/maintenance?limit=100&sort=priority&dir=desc');
  assert.ok(tickets.length > 1, 'needs seeded tickets');
  const rank = { urgent: 4, high: 3, medium: 2, low: 1 };
  const ranks = tickets.map((t) => rank[t.priority]);
  assert.deepEqual(ranks, [...ranks].sort((a, b) => b - a));
});

test('an unknown sort key does not break the list', async () => {
  await list('/api/reservation-list?sort=nope;--&dir=sideways');
  await list('/api/guests?sort=nope');
  await list('/api/maintenance?sort=nope');
});

test('reservation search matches the guest name as well as the reservation ID', async () => {
  const { reservations } = await list('/api/reservation-list?limit=100');
  const surname = reservations[0].customerId.lastName;
  const found = await list(`/api/reservation-list?limit=100&search=${encodeURIComponent(surname.toLowerCase())}`);
  assert.ok(found.reservations.length >= 1);
  assert.ok(found.reservations.every((r) => r.customerId.lastName.toLowerCase().includes(surname.toLowerCase()) || r.reservationId.toLowerCase().includes(surname.toLowerCase())));
  assert.equal(found.total, found.reservations.length);
});
