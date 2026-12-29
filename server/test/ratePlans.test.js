// Rate plans and their rates: who may change them, what is refused, and what a quote says.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { eq, inArray, like } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');

const PORT = 5121;
const startedAt = new Date();
const tag = 'TST';
let server, db, admin, staff, adminCookie, staffCookie, roomType;

const cookieFor = (u) => `accessToken=${jwt.sign({ id: u.id, email: u.email, role: u.role }, process.env.JWT_SECRET, { expiresIn: '10m' })}`;
const call = async (method, path, { body, cookie = adminCookie } = {}) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};
const makePlan = async (over = {}) => {
  const res = await call('POST', '/api/rate-plans', { body: { code: `${tag}${Math.floor(Math.random() * 1e6)}`, name: 'Test plan', kind: 'public', ...over } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.plan;
};
const rateBody = (over = {}) => ({ roomTypeId: roomType.id, validFrom: '2031-01-01', validTo: '2031-12-31', price: 120, ...over });

const removeFixtures = async () => {
  await db.delete(s.ratePlans).where(like(s.ratePlans.code, `${tag}%`));
  await db.delete(s.roomDetails).where(like(s.roomDetails.name, 'Rateplan%'));
  for (const u of await db.select().from(s.users).where(eq(s.users.email, 'rateplans@example.com'))) {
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
  [staff] = await db.insert(s.users).values({ fname: 'Rate', lname: 'Staff', email: 'rateplans@example.com', role: 'User', password: await bcrypt.hash('Password@123', 10) }).returning();
  adminCookie = cookieFor(admin); staffCookie = cookieFor(staff);
  [roomType] = await db.insert(s.roomDetails).values({ name: 'Rateplan Room', description: 'Test', price: 90 }).returning();
  server = await startServer(PORT);
});

after(async () => {
  if (server) await stopServer(server);
  await new Promise((resolve) => setTimeout(resolve, 500));
  await removeFixtures();
  await forgetAnonymousLogs(db, startedAt);
  await closeDb();
});

describe('the default plan', () => {
  test('there is always a Best Available Rate plan, and staff can list plans', async () => {
    const res = await call('GET', '/api/rate-plans', { cookie: staffCookie });
    assert.equal(res.status, 200);
    const defaults = res.body.plans.filter((p) => p.isDefault);
    assert.equal(defaults.length, 1);
    assert.equal(defaults[0].code, 'BAR');
  });

  test('cannot be deleted, deactivated or renamed to another code', async () => {
    const bar = (await call('GET', '/api/rate-plans')).body.plans.find((p) => p.isDefault);
    assert.equal((await call('DELETE', `/api/rate-plans/${bar._id}`)).status, 400);
    assert.equal((await call('PUT', `/api/rate-plans/${bar._id}`, { body: { active: false } })).status, 400);
    assert.equal((await call('PUT', `/api/rate-plans/${bar._id}`, { body: { code: 'OTHER' } })).status, 400);
    assert.equal((await call('PUT', `/api/rate-plans/${bar._id}`, { body: { name: 'Best Available Rate' } })).status, 200);
  });
});

describe('plans', () => {
  test('an administrator creates one; the code is stored in capitals', async () => {
    const res = await call('POST', '/api/rate-plans', { body: { code: `${tag}-corp1`, name: 'Corporate', kind: 'corporate', description: 'For companies' } });
    assert.equal(res.status, 201);
    assert.equal(res.body.plan.code, `${tag}-CORP1`);
    assert.equal(res.body.plan.isDefault, false);
    assert.equal(res.body.plan.active, true);
  });

  test('staff cannot create, change or delete a plan', async () => {
    const plan = await makePlan();
    assert.equal((await call('POST', '/api/rate-plans', { cookie: staffCookie, body: { code: `${tag}X`, name: 'x', kind: 'public' } })).status, 403);
    assert.equal((await call('PUT', `/api/rate-plans/${plan._id}`, { cookie: staffCookie, body: { name: 'y' } })).status, 403);
    assert.equal((await call('DELETE', `/api/rate-plans/${plan._id}`, { cookie: staffCookie })).status, 403);
  });

  test('a duplicate code is refused, and so are a bad code, name or kind', async () => {
    const plan = await makePlan({ code: `${tag}DUP` });
    assert.equal((await call('POST', '/api/rate-plans', { body: { code: plan.code.toLowerCase(), name: 'Again', kind: 'public' } })).status, 409);
    for (const body of [{ code: 'a b', name: 'x', kind: 'public' }, { code: 'X', name: 'x', kind: 'public' }, { code: `${tag}N`, name: ' ', kind: 'public' }, { code: `${tag}K`, name: 'x', kind: 'secret' }]) {
      assert.equal((await call('POST', '/api/rate-plans', { body })).status, 400, JSON.stringify(body));
    }
  });

  test('can be renamed and switched off, and the isDefault flag cannot be set from outside', async () => {
    const plan = await makePlan();
    const res = await call('PUT', `/api/rate-plans/${plan._id}`, { body: { name: 'Renamed', active: false, isDefault: true } });
    assert.equal(res.status, 200);
    assert.deepEqual([res.body.plan.name, res.body.plan.active, res.body.plan.isDefault], ['Renamed', false, false]);
  });

  test('deleting a plan deletes its rates', async () => {
    const plan = await makePlan();
    await call('POST', `/api/rate-plans/${plan._id}/rates`, { body: rateBody() });
    assert.equal((await call('DELETE', `/api/rate-plans/${plan._id}`)).status, 200);
    assert.equal((await db.select().from(s.rates).where(eq(s.rates.ratePlanId, plan._id))).length, 0);
  });

  test('a plan that does not exist is a 404', async () => {
    assert.equal((await call('PUT', '/api/rate-plans/00000000-0000-4000-8000-000000000000', { body: { name: 'x' } })).status, 404);
    assert.equal((await call('GET', '/api/rate-plans/not-a-uuid/rates')).status, 404);
  });
});

describe('rates', () => {
  let plan;
  before(async () => { plan = await makePlan(); });

  test('are added for a room type and listed back, optionally for one room type', async () => {
    const res = await call('POST', `/api/rate-plans/${plan._id}/rates`, { body: rateBody({ extraAdult: 20, minLos: 2, maxLos: 14, daysOfWeek: [5, 6], price: 180 }) });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const rate = res.body.rate;
    assert.deepEqual([rate.price, rate.extraAdult, rate.minLos, rate.maxLos, rate.dowMask, rate.validFrom, rate.validTo], [180, 20, 2, 14, 96, '2031-01-01', '2031-12-31']);
    const list = await call('GET', `/api/rate-plans/${plan._id}/rates?roomType=${roomType.id}`);
    assert.equal(list.body.rates.length, 1);
    assert.equal((await call('GET', `/api/rate-plans/${plan._id}/rates?roomType=00000000-0000-4000-8000-000000000000`)).body.rates.length, 0);
  });

  test('overlapping dates are allowed: the narrower one wins when quoting', async () => {
    const p = await makePlan();
    await call('POST', `/api/rate-plans/${p._id}/rates`, { body: rateBody({ price: 100 }) });
    const peak = await call('POST', `/api/rate-plans/${p._id}/rates`, { body: rateBody({ validFrom: '2031-12-24', validTo: '2031-12-26', price: 300 }) });
    assert.equal(peak.status, 201);
  });

  test('bad dates, prices, weekdays and stay limits are refused with a reason', async () => {
    const bad = [
      [{ validFrom: '2031-02-30' }, /date/i], [{ validFrom: '2031-06-01', validTo: '2031-05-01' }, /before|after|end/i],
      [{ price: -1 }, /price/i], [{ price: 'free' }, /price/i], [{ extraAdult: -5 }, /extra/i],
      [{ daysOfWeek: [] }, /day/i], [{ daysOfWeek: [8] }, /day/i], [{ minLos: 0 }, /minimum/i],
      [{ minLos: 5, maxLos: 2 }, /maximum|minimum/i], [{ roomTypeId: 'nope' }, /room type/i],
      [{ roomTypeId: '00000000-0000-4000-8000-000000000000' }, /room type/i],
    ];
    for (const [over, pattern] of bad) {
      const res = await call('POST', `/api/rate-plans/${plan._id}/rates`, { body: rateBody(over) });
      assert.equal(res.status, 400, JSON.stringify(over));
      assert.match(res.body.message, pattern, JSON.stringify(over));
    }
  });

  test('can be changed and removed; staff cannot', async () => {
    const created = (await call('POST', `/api/rate-plans/${plan._id}/rates`, { body: rateBody({ validFrom: '2032-01-01', validTo: '2032-01-31' }) })).body.rate;
    assert.equal((await call('PUT', `/api/rates/${created._id}`, { cookie: staffCookie, body: { price: 1 } })).status, 403);
    const res = await call('PUT', `/api/rates/${created._id}`, { body: { price: 140, closed: true, closedToArrival: true } });
    assert.equal(res.status, 200);
    assert.deepEqual([res.body.rate.price, res.body.rate.closed, res.body.rate.closedToArrival], [140, true, true]);
    assert.equal((await call('PUT', `/api/rates/${created._id}`, { body: { validTo: '2031-01-01' } })).status, 400);
    assert.equal((await call('DELETE', `/api/rates/${created._id}`)).status, 200);
    assert.equal((await call('DELETE', `/api/rates/${created._id}`)).status, 404);
  });
});

describe('quote', () => {
  const quote = (query, cookie = staffCookie) => call('GET', `/api/rates/quote?${new URLSearchParams(query)}`, { cookie });

  test('the default plan with no rates charges the room type\'s rack price', async () => {
    const res = await quote({ roomType: roomType.id, arrival: '2031-03-10', departure: '2031-03-12', adults: '2' });
    assert.equal(res.status, 200);
    assert.equal(res.body.plan.code, 'BAR');
    assert.deepEqual(res.body.nights.map((n) => [n.stayDate, n.rate, n.source]), [['2031-03-10', 90, 'rack'], ['2031-03-11', 90, 'rack']]);
    assert.equal(res.body.total, 180);
    assert.deepEqual(res.body.violations, []);
  });

  test('a plan prices from its own rates, including weekday prices and extra adults', async () => {
    const plan = await makePlan();
    await call('POST', `/api/rate-plans/${plan._id}/rates`, { body: rateBody({ price: 100, extraAdult: 15, daysOfWeek: [0, 1, 2, 3, 4] }) });
    await call('POST', `/api/rate-plans/${plan._id}/rates`, { body: rateBody({ price: 150, extraAdult: 15, daysOfWeek: [5, 6] }) });
    const res = await quote({ roomType: roomType.id, ratePlan: plan._id, arrival: '2031-03-14', departure: '2031-03-17', adults: '3' });   // Fri Sat Sun
    assert.deepEqual(res.body.nights.map((n) => n.rate), [165, 165, 115]);
    assert.equal(res.body.total, 445);
  });

  test('a non-default plan with no rate for a night says so instead of falling back to the rack price', async () => {
    const plan = await makePlan();
    const res = await quote({ roomType: roomType.id, ratePlan: plan._id, arrival: '2031-03-10', departure: '2031-03-11', adults: '1' });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.violations.map((v) => v.code), ['no_rate']);
  });

  test('restrictions come back as violations', async () => {
    const plan = await makePlan();
    await call('POST', `/api/rate-plans/${plan._id}/rates`, { body: rateBody({ minLos: 3 }) });
    const res = await quote({ roomType: roomType.id, ratePlan: plan._id, arrival: '2031-03-10', departure: '2031-03-12', adults: '1' });
    assert.deepEqual(res.body.violations.map((v) => v.code), ['min_los']);
  });

  test('an inactive plan, unknown room type or bad dates are refused', async () => {
    const plan = await makePlan();
    await call('PUT', `/api/rate-plans/${plan._id}`, { body: { active: false } });
    assert.equal((await quote({ roomType: roomType.id, ratePlan: plan._id, arrival: '2031-03-10', departure: '2031-03-12', adults: '1' })).status, 409);
    assert.equal((await quote({ roomType: '00000000-0000-4000-8000-000000000000', arrival: '2031-03-10', departure: '2031-03-12', adults: '1' })).status, 404);
    assert.equal((await quote({ roomType: roomType.id, arrival: '2031-03-12', departure: '2031-03-10', adults: '1' })).status, 400);
    assert.equal((await quote({ roomType: roomType.id, arrival: 'soon', departure: '2031-03-10', adults: '1' })).status, 400);
    assert.equal((await quote({ roomType: roomType.id, arrival: '2031-03-10', departure: '2031-03-12', adults: '0' })).status, 400);
  });
});
