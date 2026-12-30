// Company and travel-agent accounts: who may manage them, duplicate protection, and linking a booking to one.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { eq, inArray, like } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');

const PORT = 5126;
const startedAt = new Date();
const surname = 'Cotest';
const tag = 'ZZTest';
let server, db, admin, staff, adminCookie, staffCookie, guest, roomType;

const cookieFor = (u) => `accessToken=${jwt.sign({ id: u.id, email: u.email, role: u.role }, process.env.JWT_SECRET, { expiresIn: '10m' })}`;
const call = async (method, path, { body, cookie = adminCookie } = {}) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};
const make = (over = {}) => call('POST', '/api/companies', { body: { name: `${tag} Holdings`, ...over } });
const book = (extra = {}) => call('POST', '/api/reservation-list', {
  body: { customerId: guest.customerId, roomType: roomType.id, arrivalDate: '2031-03-01', departureDate: '2031-03-03', numAdults: 2, numChildren: 0, daysOfStay: 2, bookingChannel: 'Phone', ...extra },
});

const removeFixtures = async () => {
  const booked = await db.select().from(s.reservations).where(inArray(s.reservations.customerId,
    (await db.select({ id: s.guests.id }).from(s.guests).where(eq(s.guests.lastName, surname))).map((g) => g.id).concat(['00000000-0000-0000-0000-000000000000'])));
  if (booked.length) await db.delete(s.reservations).where(inArray(s.reservations.id, booked.map((r) => r.id)));
  await db.delete(s.companies).where(like(s.companies.name, `${tag}%`));
  const types = await db.select().from(s.roomDetails).where(like(s.roomDetails.name, `${surname}%`));
  if (types.length) {
    await db.delete(s.rooms).where(inArray(s.rooms.roomTypeId, types.map((t) => t.id)));
    await db.delete(s.roomDetails).where(inArray(s.roomDetails.id, types.map((t) => t.id)));
  }
  await db.delete(s.ratePlans).where(like(s.ratePlans.code, 'COT%'));
  await db.delete(s.guests).where(eq(s.guests.lastName, surname));
  for (const u of await db.select().from(s.users).where(eq(s.users.email, 'cotest@example.com'))) {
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
  [staff] = await db.insert(s.users).values({ fname: 'Co', lname: 'Staff', email: 'cotest@example.com', role: 'User', password: await bcrypt.hash('Password@123', 10) }).returning();
  adminCookie = cookieFor(admin); staffCookie = cookieFor(staff);
  [guest] = await db.insert(s.guests).values({
    customerId: 'CCOTST', firstName: 'Co', lastName: surname, phone: '0100000012', email: 'cotest@example.com',
    identification: 'CO-1', dateOfBirth: new Date('1990-01-01'), nationality: 'Malaysia', address: 'Test',
  }).returning();
  [roomType] = await db.insert(s.roomDetails).values({ name: `${surname} Standard`, description: 'Test', price: 90 }).returning();
  await db.insert(s.rooms).values(Array.from({ length: 8 }, (_, i) => ({ roomNumber: 99971 + i, roomTypeId: roomType.id, roomStatus: 'Vacant' })));
  server = await startServer(PORT);
});

after(async () => {
  if (server) await stopServer(server);
  await new Promise((resolve) => setTimeout(resolve, 500));
  await removeFixtures();
  await forgetAnonymousLogs(db, startedAt);
  await closeDb();
});

describe('managing companies', () => {
  test('an administrator creates a company with sensible defaults', async () => {
    const res = await make();
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const c = res.body.company;
    assert.equal(c.name, `${tag} Holdings`);
    assert.equal(c.type, 'company');
    assert.equal(c.termsDays, 30);
    assert.equal(c.creditLimit, null);
    assert.equal(c.commissionPct, 0);
    assert.equal(c.active, true);
  });

  test('staff can read the list but not create, change or delete', async () => {
    const made = (await make({ name: `${tag} Readonly` })).body.company;
    const list = await call('GET', '/api/companies', { cookie: staffCookie });
    assert.equal(list.status, 200);
    assert.ok(list.body.companies.some((c) => c._id === made._id));
    assert.equal((await call('POST', '/api/companies', { cookie: staffCookie, body: { name: `${tag} Nope` } })).status, 403);
    assert.equal((await call('PUT', `/api/companies/${made._id}`, { cookie: staffCookie, body: { name: `${tag} Nope` } })).status, 403);
    assert.equal((await call('DELETE', `/api/companies/${made._id}`, { cookie: staffCookie })).status, 403);
  });

  test('rejects a missing name, an unknown type, a commission over 100 and a bad email', async () => {
    for (const bad of [{ name: '' }, { type: 'cruise' }, { commissionPct: 101 }, { billingEmail: 'not-an-email' }, { termsDays: -1 }, { creditLimit: -5 }]) {
      const res = await make({ name: `${tag} Bad`, ...bad });
      assert.equal(res.status, 400, JSON.stringify(bad));
    }
  });

  test('refuses a second company with the same name or registration number', async () => {
    await make({ name: `${tag} Acme`, regNo: '202001000123' });
    assert.equal((await make({ name: `  ${tag.toLowerCase()} acme ` })).status, 409);
    assert.equal((await make({ name: `${tag} Other`, regNo: '202001000123' })).status, 409);
    // blank registration numbers never collide
    assert.equal((await make({ name: `${tag} Blank1` })).status, 201);
    assert.equal((await make({ name: `${tag} Blank2` })).status, 201);
  });

  test('updates a company, and refuses a rename that collides', async () => {
    const a = (await make({ name: `${tag} Upd A` })).body.company;
    await make({ name: `${tag} Upd B` });
    const ok = await call('PUT', `/api/companies/${a._id}`, { body: { name: `${tag} Upd A`, type: 'travel_agent', termsDays: 45, creditLimit: 5000, commissionPct: 10, billingEmail: 'ap@example.com' } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.company.type, 'travel_agent');
    assert.equal(ok.body.company.termsDays, 45);
    assert.equal(ok.body.company.creditLimit, 5000);
    assert.equal((await call('PUT', `/api/companies/${a._id}`, { body: { name: `${tag} Upd B` } })).status, 409);
    assert.equal((await call('PUT', '/api/companies/00000000-0000-0000-0000-000000000000', { body: { name: `${tag} Ghost` } })).status, 404);
  });

  test('links a default rate plan, and refuses one that does not exist', async () => {
    const plan = (await call('POST', '/api/rate-plans', { body: { code: 'COT1', name: 'Corporate', kind: 'corporate' } })).body.plan;
    const ok = await make({ name: `${tag} Planned`, ratePlanId: plan._id });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.company.ratePlan.name, 'Corporate');
    assert.equal((await make({ name: `${tag} Unplanned`, ratePlanId: '00000000-0000-0000-0000-000000000000' })).status, 400);
  });

  test('lists with search, type and active filters, and counts each company\'s stays', async () => {
    const tourist = (await make({ name: `${tag} Sunrise Travel`, type: 'travel_agent' })).body.company;
    await call('PUT', `/api/companies/${tourist._id}`, { body: { active: false } });
    const byName = await call('GET', `/api/companies?search=${encodeURIComponent('sunrise')}`);
    assert.deepEqual(byName.body.companies.map((c) => c.name), [`${tag} Sunrise Travel`]);
    const agents = await call('GET', `/api/companies?type=travel_agent&search=${tag}`);
    assert.ok(agents.body.companies.every((c) => c.type === 'travel_agent'));
    const inactive = await call('GET', `/api/companies?active=false&search=${tag}`);
    assert.deepEqual(inactive.body.companies.map((c) => c.name), [`${tag} Sunrise Travel`]);
    assert.equal(byName.body.companies[0].reservationCount, 0);
    assert.ok(byName.body.total >= 1 && byName.body.pages >= 1);
  });
});

describe('booking for a company', () => {
  test('stores the company on the stay and shows it on the reservation list', async () => {
    const co = (await make({ name: `${tag} Booker` })).body.company;
    const res = await book({ companyId: co._id });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.reservation.company.name, `${tag} Booker`);
    const listed = (await call('GET', `/api/reservation-list?search=${res.body.reservation.reservationId}`)).body.reservations;
    assert.equal(listed.find((r) => r._id === res.body.reservation._id).company.name, `${tag} Booker`);
    const plain = await book();
    assert.equal(plain.body.reservation.company, null);
    assert.equal((await call('GET', `/api/companies?search=Booker`)).body.companies[0].reservationCount, 1);
  });

  test('refuses an unknown company, and a company that is switched off', async () => {
    assert.equal((await book({ companyId: '00000000-0000-0000-0000-000000000000' })).status, 404);
    const off = (await make({ name: `${tag} Dormant` })).body.company;
    await call('PUT', `/api/companies/${off._id}`, { body: { active: false } });
    assert.equal((await book({ companyId: off._id })).status, 400);
  });

  test('uses the company\'s rate plan when the booking names none', async () => {
    const plan = (await call('POST', '/api/rate-plans', { body: { code: 'COT2', name: 'Corp Rate', kind: 'corporate' } })).body.plan;
    const rate = await call('POST', `/api/rate-plans/${plan._id}/rates`, { body: { roomTypeId: roomType.id, validFrom: '2031-01-01', validTo: '2031-12-31', price: 70 } });
    assert.equal(rate.status, 201, JSON.stringify(rate.body));
    const co = (await make({ name: `${tag} Rated`, ratePlanId: plan._id })).body.company;
    const res = await book({ companyId: co._id });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.reservation.ratePlan.name, 'Corp Rate');
    const explicit = await book({ companyId: co._id, ratePlanId: (await call('GET', '/api/rate-plans')).body.plans.find((p) => p.isDefault)._id });
    assert.notEqual(explicit.body.reservation.ratePlan.name, 'Corp Rate');
  });

  test('a confirmed stay can be moved to a company and back', async () => {
    const co = (await make({ name: `${tag} Mover` })).body.company;
    const r = (await book()).body.reservation;
    const set = await call('PATCH', `/api/reservation-list/${r._id}`, { body: { companyId: co._id } });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.equal(set.body.reservation.company.name, `${tag} Mover`);
    const cleared = await call('PATCH', `/api/reservation-list/${r._id}`, { body: { companyId: null } });
    assert.equal(cleared.body.reservation.company, null);
  });

  test('deleting is refused while stays use the company, and allowed once none do', async () => {
    const used = (await make({ name: `${tag} Used` })).body.company;
    await book({ companyId: used._id });
    assert.equal((await call('DELETE', `/api/companies/${used._id}`)).status, 409);
    const unused = (await make({ name: `${tag} Unused` })).body.company;
    assert.equal((await call('DELETE', `/api/companies/${unused._id}`)).status, 200);
    assert.equal((await call('GET', `/api/companies?search=Unused`)).body.companies.length, 0);
  });
});
