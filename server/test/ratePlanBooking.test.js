// Booking, editing and extending under a rate plan: nights take the plan's prices and its restrictions are enforced.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { eq, inArray, like } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');
const { bookRoom } = await import('../controllers/reservation.controller.js');

const PORT = 5122;
const startedAt = new Date();
const surname = 'Planstay';
let server, db, admin, staff, adminCookie, staffCookie, guest, cheap, dear;

const cookieFor = (u) => `accessToken=${jwt.sign({ id: u.id, email: u.email, role: u.role }, process.env.JWT_SECRET, { expiresIn: '10m' })}`;
const call = async (method, path, { body, cookie = adminCookie } = {}) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};
const plan = async (over = {}) => (await call('POST', '/api/rate-plans', { body: { code: `PSB${Math.floor(Math.random() * 1e6)}`, name: 'Plan stay', kind: 'public', ...over } })).body.plan;
const addRate = async (p, over = {}) => {
  const res = await call('POST', `/api/rate-plans/${p._id}/rates`, { body: { roomTypeId: cheap.id, validFrom: '2031-01-01', validTo: '2031-12-31', price: 100, ...over } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.rate;
};
const book = (arrival, departure, extra = {}, cookie = adminCookie, type = cheap) => {
  const nights = Math.round((Date.parse(departure) - Date.parse(arrival)) / 86400000);
  return call('POST', '/api/reservation-list', { cookie, body: { customerId: guest.customerId, roomType: type.id, arrivalDate: arrival, departureDate: departure, numAdults: 2, numChildren: 0, daysOfStay: nights, bookingChannel: 'Phone', ...extra } });
};
const nightsOf = async (id) => (await db.select().from(s.reservationNights).where(eq(s.reservationNights.reservationId, id))).sort((a, b) => a.stayDate.localeCompare(b.stayDate));
const rates = async (id) => (await nightsOf(id)).map((n) => [n.stayDate, n.rate]);

const removeFixtures = async () => {
  const types = await db.select().from(s.roomDetails).where(like(s.roomDetails.name, `${surname}%`));
  if (types.length) {
    const ids = types.map((t) => t.id);
    const booked = await db.select().from(s.reservations).where(inArray(s.reservations.roomTypeId, ids));
    if (booked.length) await db.delete(s.reservations).where(inArray(s.reservations.id, booked.map((r) => r.id)));
    await db.delete(s.rooms).where(inArray(s.rooms.roomTypeId, ids));
    await db.delete(s.roomDetails).where(inArray(s.roomDetails.id, ids));
  }
  await db.delete(s.ratePlans).where(like(s.ratePlans.code, 'PSB%'));
  await db.delete(s.guests).where(eq(s.guests.lastName, surname));
  for (const u of await db.select().from(s.users).where(eq(s.users.email, 'planstay@example.com'))) {
    await db.delete(s.activityLogs).where(eq(s.activityLogs.userId, u.id));
    await db.delete(s.approvalRequests).where(eq(s.approvalRequests.requestedById, u.id));
    await db.delete(s.notifications).where(eq(s.notifications.userId, u.id));
    await db.delete(s.users).where(eq(s.users.id, u.id));
  }
};

before(async () => {
  db = getDb();
  await removeFixtures();
  [admin] = await db.select().from(s.users).where(eq(s.users.role, 'Administrator'));
  [staff] = await db.insert(s.users).values({ fname: 'Plan', lname: 'Staff', email: 'planstay@example.com', role: 'User', password: await bcrypt.hash('Password@123', 10) }).returning();
  adminCookie = cookieFor(admin); staffCookie = cookieFor(staff);
  [guest] = await db.insert(s.guests).values({
    customerId: 'CPLANS', firstName: 'Plan', lastName: surname, phone: '0100000011', email: 'planstay@example.com',
    identification: 'PS-1', dateOfBirth: new Date('1990-01-01'), nationality: 'Malaysia', address: 'Test',
  }).returning();
  [cheap] = await db.insert(s.roomDetails).values({ name: `${surname} Standard`, description: 'Test', price: 90 }).returning();
  [dear] = await db.insert(s.roomDetails).values({ name: `${surname} Suite`, description: 'Test', price: 300 }).returning();
  await db.insert(s.rooms).values([
    { roomNumber: 99961, roomTypeId: cheap.id, roomStatus: 'Vacant' }, { roomNumber: 99962, roomTypeId: cheap.id, roomStatus: 'Vacant' },
    { roomNumber: 99963, roomTypeId: dear.id, roomStatus: 'Vacant' },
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
  test('without a plan it uses the default plan and the rack price', async () => {
    const res = await book('2031-03-10', '2031-03-12');
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.reservation.ratePlan.code, 'BAR');
    assert.deepEqual(await rates(res.body.reservation._id), [['2031-03-10', 90], ['2031-03-11', 90]]);
    assert.equal(res.body.reservation.roomCharge, 180);
  });

  test('under a plan, every night takes that plan\'s price and records the plan', async () => {
    const p = await plan();
    await addRate(p, { price: 100, daysOfWeek: [0, 1, 2, 3, 4], extraAdult: 20 });
    await addRate(p, { price: 160, daysOfWeek: [5, 6], extraAdult: 20 });
    const res = await book('2031-03-14', '2031-03-17', { ratePlanId: p._id, numAdults: 3 });   // Fri Sat Sun, one extra adult
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.deepEqual(await rates(res.body.reservation._id), [['2031-03-14', 180], ['2031-03-15', 180], ['2031-03-16', 120]]);
    assert.equal(res.body.reservation.ratePlan.code, p.code);
    assert.ok((await nightsOf(res.body.reservation._id)).every((n) => n.ratePlanId === p._id));
  });

  test('a restriction stops the booking, says why and leaves nothing behind', async () => {
    const p = await plan();
    await addRate(p, { minLos: 3 });
    const before = (await db.select().from(s.reservations).where(eq(s.reservations.customerId, guest.id))).length;
    const res = await book('2031-04-10', '2031-04-12', { ratePlanId: p._id });
    assert.equal(res.status, 409);
    assert.match(res.body.message, /3 nights/);
    assert.deepEqual(res.body.violations.map((v) => v.code), ['min_los']);
    assert.equal((await db.select().from(s.reservations).where(eq(s.reservations.customerId, guest.id))).length, before);
  });

  test('a night with no rate on a non-default plan is not for sale', async () => {
    const p = await plan();
    const res = await book('2031-04-10', '2031-04-12', { ratePlanId: p._id });
    assert.equal(res.status, 409);
    assert.equal(res.body.violations[0].code, 'no_rate');
  });

  test('only an administrator can override a restriction', async () => {
    const p = await plan();
    await addRate(p, { minLos: 3 });
    const staffTry = await book('2031-05-10', '2031-05-12', { ratePlanId: p._id, overrideRestrictions: true }, staffCookie);
    assert.equal(staffTry.status, 409);
    const adminTry = await book('2031-05-10', '2031-05-12', { ratePlanId: p._id, overrideRestrictions: true });
    assert.equal(adminTry.status, 201, JSON.stringify(adminTry.body));
  });

  test('an inactive or unknown plan is refused', async () => {
    const p = await plan();
    await call('PUT', `/api/rate-plans/${p._id}`, { body: { active: false } });
    assert.equal((await book('2031-06-10', '2031-06-12', { ratePlanId: p._id })).status, 409);
    assert.equal((await book('2031-06-10', '2031-06-12', { ratePlanId: '00000000-0000-4000-8000-000000000000' })).status, 404);
  });

  test('a booking imported from a platform is accepted even against a restriction', async () => {
    const p = await plan();
    await addRate(p, { closed: true });
    const r = await bookRoom(guest, cheap, { numAdults: 1, numChildren: 0, daysOfStay: 2, arrivalDate: '2031-07-01', departureDate: '2031-07-03', bookingChannel: 'Agoda' }, { override: true });
    assert.deepEqual(await rates(r.id), [['2031-07-01', 90], ['2031-07-02', 90]]);
  });
});

describe('extending', () => {
  test('prices only the new nights, at the plan\'s price for those dates', async () => {
    const p = await plan();
    await addRate(p, { price: 100 });
    await addRate(p, { price: 250, validFrom: '2031-08-12', validTo: '2031-08-20' });
    const id = (await book('2031-08-10', '2031-08-12', { ratePlanId: p._id })).body.reservation._id;
    assert.equal((await call('PUT', `/api/reservation-list/${id}/extend`, { body: { departureDate: '2031-08-14' } })).status, 200);
    assert.deepEqual(await rates(id), [['2031-08-10', 100], ['2031-08-11', 100], ['2031-08-12', 250], ['2031-08-13', 250]]);
  });

  test('is refused when a new night is closed, and nothing changes', async () => {
    const p = await plan();
    await addRate(p, { price: 100 });
    await addRate(p, { closed: true, validFrom: '2031-09-12', validTo: '2031-09-12' });
    const id = (await book('2031-09-10', '2031-09-12', { ratePlanId: p._id })).body.reservation._id;
    const res = await call('PUT', `/api/reservation-list/${id}/extend`, { body: { departureDate: '2031-09-14' } });
    assert.equal(res.status, 409);
    assert.deepEqual(res.body.violations.map((v) => v.code), ['closed']);
    assert.equal((await rates(id)).length, 2);
  });

  test('is not blocked by a night that was closed after it was sold', async () => {
    const p = await plan();
    await addRate(p, { price: 100 });
    const id = (await book('2031-10-10', '2031-10-12', { ratePlanId: p._id })).body.reservation._id;
    await addRate(p, { closed: true, validFrom: '2031-10-10', validTo: '2031-10-11', price: 100 });
    assert.equal((await call('PUT', `/api/reservation-list/${id}/extend`, { body: { departureDate: '2031-10-13' } })).status, 200);
    assert.equal((await rates(id)).length, 3);
  });
});

describe('editing', () => {
  test('moving to another plan reprices every night', async () => {
    const a = await plan(); const b = await plan();
    await addRate(a, { price: 100 }); await addRate(b, { price: 140 });
    const id = (await book('2031-11-10', '2031-11-12', { ratePlanId: a._id })).body.reservation._id;
    const res = await call('PATCH', `/api/reservation-list/${id}`, { body: { ratePlanId: b._id } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(await rates(id), [['2031-11-10', 140], ['2031-11-11', 140]]);
    assert.equal(res.body.reservation.ratePlan.code, b.code);
  });

  test('moving to a room type the plan has no rate for is refused', async () => {
    const p = await plan();
    await addRate(p, { price: 100 });
    const id = (await book('2031-11-20', '2031-11-22', { ratePlanId: p._id })).body.reservation._id;
    const res = await call('PATCH', `/api/reservation-list/${id}`, { body: { roomType: dear.id } });
    assert.equal(res.status, 409);
    assert.equal(res.body.violations[0].code, 'no_rate');
    assert.deepEqual(await rates(id), [['2031-11-20', 100], ['2031-11-21', 100]]);
  });

  test('shortening a stay below the plan\'s minimum is refused', async () => {
    const p = await plan();
    await addRate(p, { price: 100, minLos: 2 });
    const id = (await book('2031-12-01', '2031-12-04', { ratePlanId: p._id })).body.reservation._id;
    const res = await call('PATCH', `/api/reservation-list/${id}`, { body: { departureDate: '2031-12-02' } });
    assert.equal(res.status, 409);
    assert.equal(res.body.violations[0].code, 'min_los');
  });

  test('changing only the guest count leaves the nights alone', async () => {
    const p = await plan();
    await addRate(p, { price: 100 });
    const id = (await book('2031-12-10', '2031-12-12', { ratePlanId: p._id })).body.reservation._id;
    await addRate(p, { price: 999, validFrom: '2031-12-10', validTo: '2031-12-12' });
    assert.equal((await call('PATCH', `/api/reservation-list/${id}`, { body: { numAdults: 1 } })).status, 200);
    assert.deepEqual(await rates(id), [['2031-12-10', 100], ['2031-12-11', 100]]);
  });
});

describe('deleting a plan', () => {
  test('is refused while a booking uses it, and allowed once none does', async () => {
    const used = await plan(); const unused = await plan();
    await addRate(used, { price: 100 });
    await book('2031-02-10', '2031-02-12', { ratePlanId: used._id });
    const refused = await call('DELETE', `/api/rate-plans/${used._id}`);
    assert.equal(refused.status, 409);
    assert.match(refused.body.message, /switch it off|in use/i);
    assert.equal((await call('DELETE', `/api/rate-plans/${unused._id}`)).status, 200);
  });
});
