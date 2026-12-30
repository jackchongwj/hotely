// The night audit closes a business date: it lists what is out of order, records the day's figures and moves the date on.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { eq, inArray, like, gte } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');
const { hotelToday, addDaysKey } = await import('../utils/stayNights.js');
const { getBusinessDate, setBusinessDate } = await import('../services/businessDate.service.js');
const { runDueAudits } = await import('../services/nightAudit.service.js');

const PORT = 5125;
const startedAt = new Date();
const surname = 'Nightaudit';
let server, db, guest, type, adminCookie, staffCookie, staff, saved, today, yesterday;

const call = async (method, path, { body, cookie = adminCookie } = {}) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, {
    method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
const at = (key) => new Date(`${key}T00:00:00Z`);
const stay = async (code, arrive, depart, flags = {}, rate = 100) => {
  const [r] = await db.insert(s.reservations).values({
    reservationId: code, customerId: guest.id, numAdults: 1, numChildren: 0, roomTypeId: type.id, bookingChannel: 'Phone',
    arrivalDate: at(arrive), departureDate: at(depart), daysOfStay: Math.round((at(depart) - at(arrive)) / 86400000), ...flags,
  }).returning();
  const nights = [];
  for (let d = arrive; d < depart; d = addDaysKey(d, 1)) nights.push({ reservationId: r.id, stayDate: d, rate });
  await db.insert(s.reservationNights).values(nights);
  return r;
};
const closedRuns = (dates) => db.select().from(s.auditRuns).where(inArray(s.auditRuns.businessDate, dates));

const removeFixtures = async () => {
  const types = await db.select().from(s.roomDetails).where(like(s.roomDetails.name, `${surname}%`));
  if (types.length) {
    const ids = types.map((t) => t.id);
    const rs = await db.select({ id: s.reservations.id }).from(s.reservations).where(inArray(s.reservations.roomTypeId, ids));
    if (rs.length) {
      const rids = rs.map((r) => r.id);
      const invs = await db.select({ id: s.invoices.id }).from(s.invoices).where(inArray(s.invoices.reservationId, rids));
      if (invs.length) {
        await db.delete(s.invoicePayments).where(inArray(s.invoicePayments.invoiceId, invs.map((i) => i.id)));
        await db.delete(s.invoiceLineItems).where(inArray(s.invoiceLineItems.invoiceId, invs.map((i) => i.id)));
        await db.delete(s.invoices).where(inArray(s.invoices.id, invs.map((i) => i.id)));
      }
      await db.delete(s.folios).where(inArray(s.folios.reservationId, rids));
      await db.delete(s.reservations).where(inArray(s.reservations.id, rids));
    }
    await db.delete(s.roomDetails).where(inArray(s.roomDetails.id, ids));
  }
  await db.delete(s.guests).where(eq(s.guests.lastName, surname));
  const [old] = await db.select({ id: s.users.id }).from(s.users).where(eq(s.users.email, 'nightaudit-staff@example.com'));
  if (old) {
    await db.delete(s.activityLogs).where(eq(s.activityLogs.userId, old.id));
    await db.update(s.auditRuns).set({ runById: null }).where(eq(s.auditRuns.runById, old.id));
    await db.delete(s.users).where(eq(s.users.id, old.id));
  }
};

before(async () => {
  db = getDb();
  await removeFixtures();
  today = hotelToday(); yesterday = addDaysKey(today, -1);
  [{ businessDate: saved }] = await db.select({ businessDate: s.hotelSettings.businessDate }).from(s.hotelSettings);
  const [admin] = await db.select().from(s.users).where(eq(s.users.role, 'Administrator'));
  adminCookie = `accessToken=${jwt.sign({ id: admin.id, email: admin.email, role: admin.role }, process.env.JWT_SECRET, { expiresIn: '10m' })}`;
  [staff] = await db.insert(s.users).values({ fname: 'Night', lname: 'Staff', email: 'nightaudit-staff@example.com', role: 'User', password: await bcrypt.hash('x', 4) }).returning();
  staffCookie = `accessToken=${jwt.sign({ id: staff.id, email: staff.email, role: staff.role }, process.env.JWT_SECRET, { expiresIn: '10m' })}`;
  [guest] = await db.insert(s.guests).values({ customerId: 'CNAUD', firstName: 'Night', lastName: surname, phone: '0100000014', email: 'nightaudit@example.com', identification: 'NA-1', dateOfBirth: new Date('1990-01-01'), nationality: 'Malaysia', address: 'Test' }).returning();
  [type] = await db.insert(s.roomDetails).values({ name: `${surname} Room`, description: 'Test', price: 100 }).returning();
  server = await startServer(PORT);
});

after(async () => {
  if (server) await stopServer(server);
  await new Promise((resolve) => setTimeout(resolve, 500));
  await db.delete(s.auditRuns).where(gte(s.auditRuns.runAt, startedAt));
  await db.update(s.hotelSettings).set({ businessDate: saved });
  await removeFixtures();
  await forgetAnonymousLogs(db, startedAt);
  await closeDb();
});

describe('who may use it', () => {
  test('staff cannot preview or run it', async () => {
    assert.equal((await call('GET', '/api/night-audit/preview', { cookie: staffCookie })).status, 403);
    assert.equal((await call('POST', '/api/night-audit', { cookie: staffCookie, body: {} })).status, 403);
    assert.equal((await call('GET', '/api/night-audit', { cookie: staffCookie })).status, 403);
  });
});

describe('the preview', () => {
  test('lists arrivals not checked in, overdue departures and occupied rooms with no stay', async () => {
    await setBusinessDate(yesterday);
    await stay('RNA01', yesterday, today);                                           // due in yesterday, never arrived
    await stay('RNA02', addDaysKey(yesterday, -2), yesterday, { checkedIn: true });  // should have left by yesterday
    const [room] = await db.insert(s.rooms).values({ roomNumber: 9901, roomTypeId: type.id, roomStatus: 'Occupied' }).returning();
    try {
      const { status, body } = await call('GET', '/api/night-audit/preview');
      assert.equal(status, 200);
      assert.equal(body.businessDate, yesterday);
      assert.equal(body.canRun, true);
      assert.deepEqual(body.checks.arrivalsNotCheckedIn.filter((r) => r.reservationId.startsWith('RNA')).map((r) => r.reservationId), ['RNA01']);
      assert.deepEqual(body.checks.departuresNotCheckedOut.filter((r) => r.reservationId.startsWith('RNA')).map((r) => r.reservationId), ['RNA02']);
      assert.ok(body.checks.occupiedWithoutStay.some((r) => r.roomNumber === 9901));
    } finally {
      await db.delete(s.rooms).where(eq(s.rooms.id, room.id));
    }
  });

  test('cannot run while the business date is still today', async () => {
    await setBusinessDate(today);
    const { body } = await call('GET', '/api/night-audit/preview');
    assert.equal(body.canRun, false);
    const run = await call('POST', '/api/night-audit', { body: {} });
    assert.equal(run.status, 409);
    assert.equal(await getBusinessDate(), today);
  });
});

describe('a manual run', () => {
  test('stores the day, moves the business date on, and cannot be repeated', async () => {
    const before = await db.select().from(s.auditRuns).where(eq(s.auditRuns.businessDate, yesterday));
    assert.equal(before.length, 0, 'fixture date must not be closed yet');
    await setBusinessDate(yesterday);
    await stay('RNA10', yesterday, today, { checkedIn: true }, 120);
    const run = await call('POST', '/api/night-audit', { body: {} });
    assert.equal(run.status, 200, JSON.stringify(run.body));
    assert.equal(run.body.run.businessDate, yesterday);
    assert.equal(run.body.businessDate, today);
    assert.equal(await getBusinessDate(), today);
    const [row] = await closedRuns([yesterday]);
    assert.equal(row.mode, 'manual');
    assert.equal(row.runById !== null, true);
    const f = row.summary.figures;
    assert.ok(f.roomRevenue >= 120 && f.nightsSold >= 1 && f.roomsAvailable >= 1);
    assert.equal(f.adr, Math.round((f.roomRevenue / f.nightsSold) * 100) / 100);
    assert.equal(f.revpar, Math.round((f.roomRevenue / f.roomsAvailable) * 100) / 100);
    assert.equal((await call('POST', '/api/night-audit', { body: {} })).status, 409);
    assert.equal((await closedRuns([yesterday])).length, 1);
  });

  test('two runs at once close the date only once', async () => {
    const day = yesterday; // exactly one date is due, so only one of the two can close it
    await db.delete(s.auditRuns).where(eq(s.auditRuns.businessDate, day));
    await setBusinessDate(day);
    const [a, b] = await Promise.all([call('POST', '/api/night-audit', { body: {} }), call('POST', '/api/night-audit', { body: {} })]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    assert.equal((await closedRuns([day])).length, 1);
    assert.equal(await getBusinessDate(), addDaysKey(day, 1));
  });

  test('marks the chosen arrivals as no-shows and leaves the others alone', async () => {
    const day = addDaysKey(today, -5);
    await setBusinessDate(day);
    const gone = await stay('RNA20', day, addDaysKey(day, 1));
    const late = await stay('RNA21', day, addDaysKey(day, 1));
    const run = await call('POST', '/api/night-audit', { body: { noShowIds: [gone.id] } });
    assert.equal(run.status, 200, JSON.stringify(run.body));
    const [a] = await db.select().from(s.reservations).where(eq(s.reservations.id, gone.id));
    const [b] = await db.select().from(s.reservations).where(eq(s.reservations.id, late.id));
    assert.deepEqual([a.noShow, a.cancelled], [true, true]);
    assert.deepEqual([b.noShow, b.cancelled], [false, false]);
    const [row] = await closedRuns([day]);
    assert.equal(row.summary.figures.noShows, 1);
  });

  test('refuses a no-show for a stay that did not arrive on that date, and then closes nothing', async () => {
    const day = addDaysKey(today, -7);
    await setBusinessDate(day);
    const other = await stay('RNA22', addDaysKey(day, 1), addDaysKey(day, 2));
    const run = await call('POST', '/api/night-audit', { body: { noShowIds: [other.id] } });
    assert.equal(run.status, 400);
    assert.equal(await getBusinessDate(), day);
    assert.equal((await closedRuns([day])).length, 0);
  });

  test('brings the open invoice of an in-house stay up to date', async () => {
    const day = addDaysKey(today, -9);
    await setBusinessDate(day);
    const r = await stay('RNA30', day, addDaysKey(day, 2), { checkedIn: true });
    const created = await call('GET', `/api/invoices/reservation/${r.id}`);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const total = created.body.invoice.total;
    await db.insert(s.folios).values({ reservationId: r.id, description: 'Minibar', amount: 50, category: 'Minibar' });
    const run = await call('POST', '/api/night-audit', { body: {} });
    assert.equal(run.status, 200, JSON.stringify(run.body));
    const after = await call('GET', `/api/invoices/reservation/${r.id}`);
    assert.equal(after.body.invoice.total, total + 50);
    assert.ok(after.body.invoice.lineItems.some((l) => l.description.includes('Minibar')));
  });
});

describe('the automatic run', () => {
  const cutoff = { hour: 3, minute: 0 };

  test('closes every missed date in order, and never marks no-shows', async () => {
    const first = addDaysKey(today, -12);
    await db.delete(s.auditRuns).where(inArray(s.auditRuns.businessDate, [first, addDaysKey(first, 1)]));
    await setBusinessDate(first);
    const late = await stay('RNA40', first, addDaysKey(first, 1));
    const ran = await runDueAudits({ now: { date: addDaysKey(first, 2), time: '04:00' }, cutoff });
    assert.deepEqual(ran, [first, addDaysKey(first, 1)]);
    assert.equal(await getBusinessDate(), addDaysKey(first, 2));
    assert.deepEqual((await closedRuns([first, addDaysKey(first, 1)])).map((r) => r.mode), ['auto', 'auto']);
    const [r] = await db.select().from(s.reservations).where(eq(s.reservations.id, late.id));
    assert.equal(r.noShow, false);
  });

  test('waits for the cut-off before closing yesterday', async () => {
    const first = addDaysKey(today, -14);
    await setBusinessDate(first);
    const ran = await runDueAudits({ now: { date: addDaysKey(first, 1), time: '02:00' }, cutoff });
    assert.deepEqual(ran, []);
    assert.equal(await getBusinessDate(), first);
  });
});
