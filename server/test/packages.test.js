// Packages (breakfast and the like): who manages them, how a plan offers them, and how they reach a quote and an invoice.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { eq, inArray, like } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs, pinNoTaxes } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');

const PORT = 5123;
const startedAt = new Date();
const surname = 'Packagetest';
let server, db, adminCookie, staffCookie, guest, roomType, restore;

const cookieFor = (u) => `accessToken=${jwt.sign({ id: u.id, email: u.email, role: u.role }, process.env.JWT_SECRET, { expiresIn: '10m' })}`;
const call = async (method, path, { body, cookie = adminCookie } = {}) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};
const code = () => `PKT${Math.floor(Math.random() * 1e6)}`;
const makePackage = async (over = {}) => {
  const res = await call('POST', '/api/packages', { body: { code: code(), name: 'Breakfast', price: 15, posting: 'per_person', taxable: true, ...over } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.package;
};
const makePlan = async (packageIds = []) => {
  const plan = (await call('POST', '/api/rate-plans', { body: { code: code(), name: 'Package plan', kind: 'package' } })).body.plan;
  await call('POST', `/api/rate-plans/${plan._id}/rates`, { body: { roomTypeId: roomType.id, validFrom: '2031-01-01', validTo: '2031-12-31', price: 100 } });
  if (packageIds.length) assert.equal((await call('PUT', `/api/rate-plans/${plan._id}/packages`, { body: { packageIds } })).status, 200);
  return plan;
};
const book = (planId, adults = 2, arrival = '2031-03-10', departure = '2031-03-12') => call('POST', '/api/reservation-list', {
  body: { customerId: guest.customerId, roomType: roomType.id, arrivalDate: arrival, departureDate: departure, numAdults: adults, numChildren: 0, daysOfStay: 2, bookingChannel: 'Phone', ratePlanId: planId },
});

const removeFixtures = async () => {
  const types = await db.select().from(s.roomDetails).where(like(s.roomDetails.name, `${surname}%`));
  if (types.length) {
    const ids = types.map((t) => t.id);
    const booked = await db.select().from(s.reservations).where(inArray(s.reservations.roomTypeId, ids));
    for (const r of booked) {
      for (const inv of await db.select().from(s.invoices).where(eq(s.invoices.reservationId, r.id))) {
        await db.delete(s.invoiceLineItems).where(eq(s.invoiceLineItems.invoiceId, inv.id));
        await db.delete(s.invoices).where(eq(s.invoices.id, inv.id));
      }
      await db.delete(s.reservations).where(eq(s.reservations.id, r.id));
    }
    await db.delete(s.rooms).where(inArray(s.rooms.roomTypeId, ids));
    await db.delete(s.roomDetails).where(inArray(s.roomDetails.id, ids));
  }
  await db.delete(s.ratePlans).where(like(s.ratePlans.code, 'PKT%'));
  await db.delete(s.packages).where(like(s.packages.code, 'PKT%'));
  await db.delete(s.guests).where(eq(s.guests.lastName, surname));
  for (const u of await db.select().from(s.users).where(eq(s.users.email, 'packagetest@example.com'))) {
    await db.delete(s.activityLogs).where(eq(s.activityLogs.userId, u.id));
    await db.delete(s.approvalRequests).where(eq(s.approvalRequests.requestedById, u.id));
    await db.delete(s.notifications).where(eq(s.notifications.userId, u.id));
    await db.delete(s.users).where(eq(s.users.id, u.id));
  }
};

before(async () => {
  db = getDb();
  await removeFixtures();
  const [admin] = await db.select().from(s.users).where(eq(s.users.role, 'Administrator'));
  const [staff] = await db.insert(s.users).values({ fname: 'Pkg', lname: 'Staff', email: 'packagetest@example.com', role: 'User', password: await bcrypt.hash('Password@123', 10) }).returning();
  adminCookie = cookieFor(admin); staffCookie = cookieFor(staff);
  [guest] = await db.insert(s.guests).values({ customerId: 'CPKGT', firstName: 'Pkg', lastName: surname, phone: '0100000012', email: 'packagetest@example.com', identification: 'PK-1', dateOfBirth: new Date('1990-01-01'), nationality: 'Malaysia', address: 'Test' }).returning();
  [roomType] = await db.insert(s.roomDetails).values({ name: `${surname} Room`, description: 'Test', price: 90 }).returning();
  await db.insert(s.rooms).values([99971, 99972, 99973, 99974].map((roomNumber) => ({ roomNumber, roomTypeId: roomType.id, roomStatus: 'Vacant' })));
  restore = await pinNoTaxes(db, s.hotelSettings);
  server = await startServer(PORT);
});

after(async () => {
  if (server) await stopServer(server);
  await new Promise((resolve) => setTimeout(resolve, 500));
  await removeFixtures();
  if (restore) await restore();
  await forgetAnonymousLogs(db, startedAt);
  await closeDb();
});

describe('packages', () => {
  test('an administrator creates one, staff can list them but not change them', async () => {
    const pkg = await makePackage({ code: 'pkt-list' });
    assert.deepEqual([pkg.code, pkg.price, pkg.posting, pkg.taxable], ['PKT-LIST', 15, 'per_person', true]);
    const list = await call('GET', '/api/packages', { cookie: staffCookie });
    assert.equal(list.status, 200);
    assert.ok(list.body.packages.some((p) => p.code === 'PKT-LIST'));
    assert.equal((await call('POST', '/api/packages', { cookie: staffCookie, body: { code: 'PKTX', name: 'x', price: 1, posting: 'per_stay' } })).status, 403);
    assert.equal((await call('DELETE', `/api/packages/${pkg._id}`, { cookie: staffCookie })).status, 403);
  });

  test('refuses a duplicate code, a bad posting, a negative price and a blank name', async () => {
    const pkg = await makePackage();
    assert.equal((await call('POST', '/api/packages', { body: { code: pkg.code, name: 'again', price: 1, posting: 'per_stay' } })).status, 409);
    for (const body of [{ posting: 'daily' }, { price: -5 }, { price: 'free' }, { name: ' ' }, { code: 'a b' }]) {
      const res = await call('POST', '/api/packages', { body: { code: code(), name: 'x', price: 1, posting: 'per_stay', ...body } });
      assert.equal(res.status, 400, JSON.stringify(body));
    }
  });

  test('can be edited, and deleted', async () => {
    const pkg = await makePackage();
    const res = await call('PUT', `/api/packages/${pkg._id}`, { body: { price: 22, taxable: false } });
    assert.deepEqual([res.status, res.body.package.price, res.body.package.taxable], [200, 22, false]);
    assert.equal((await call('DELETE', `/api/packages/${pkg._id}`)).status, 200);
    assert.equal((await call('DELETE', `/api/packages/${pkg._id}`)).status, 404);
  });
});

describe('on a plan', () => {
  test('a plan lists its packages, and replacing them replaces the list', async () => {
    const a = await makePackage(); const b = await makePackage();
    const plan = await makePlan([a._id, b._id]);
    const listed = (await call('GET', '/api/rate-plans')).body.plans.find((p) => p._id === plan._id);
    assert.deepEqual([...listed.packageIds].sort(), [a._id, b._id].sort());
    await call('PUT', `/api/rate-plans/${plan._id}/packages`, { body: { packageIds: [b._id] } });
    assert.deepEqual((await call('GET', '/api/rate-plans')).body.plans.find((p) => p._id === plan._id).packageIds, [b._id]);
  });

  test('staff cannot change them and unknown packages are refused', async () => {
    const plan = await makePlan();
    assert.equal((await call('PUT', `/api/rate-plans/${plan._id}/packages`, { cookie: staffCookie, body: { packageIds: [] } })).status, 403);
    assert.equal((await call('PUT', `/api/rate-plans/${plan._id}/packages`, { body: { packageIds: ['00000000-0000-4000-8000-000000000000'] } })).status, 400);
    assert.equal((await call('PUT', `/api/rate-plans/${plan._id}/packages`, { body: { packageIds: 'all' } })).status, 400);
  });

  test('deleting a package takes it off its plans', async () => {
    const pkg = await makePackage();
    const plan = await makePlan([pkg._id]);
    await call('DELETE', `/api/packages/${pkg._id}`);
    assert.deepEqual((await call('GET', '/api/rate-plans')).body.plans.find((p) => p._id === plan._id).packageIds, []);
  });
});

describe('quote and invoice', () => {
  test('the quote lists the package lines and adds them to the total', async () => {
    const pkg = await makePackage({ price: 15, posting: 'per_person' });
    const plan = await makePlan([pkg._id]);
    const q = (await call('GET', `/api/rates/quote?${new URLSearchParams({ roomType: roomType.id, ratePlan: plan._id, arrival: '2031-03-10', departure: '2031-03-12', adults: '2' })}`)).body;
    assert.equal(q.total, 200);
    assert.deepEqual(q.packages.map((l) => [l.description, l.quantity, l.total]), [['Breakfast', 4, 60]]);
    assert.equal(q.grandTotal, 260);
  });

  test('the invoice carries a line for each package after the room, and counts it in the subtotal', async () => {
    const pkg = await makePackage({ price: 15, posting: 'per_person' });
    const stay = await makePackage({ price: 50, posting: 'per_stay', name: 'Airport transfer' });
    const plan = await makePlan([pkg._id, stay._id]);
    const reservation = (await book(plan._id, 2)).body.reservation;
    const invoice = (await call('GET', `/api/invoices/reservation/${reservation._id}`)).body.invoice;
    assert.deepEqual(invoice.lineItems.map((l) => [l.description, l.quantity, l.total]), [[`${roomType.name} × 2 nights`, 2, 200], ['Breakfast', 4, 60], ['Airport transfer', 1, 50]]);
    assert.equal(invoice.subtotal, 310);
    assert.equal(invoice.total, 310);
  });

  test('a plan with no packages invoices the room alone', async () => {
    const plan = await makePlan();
    const reservation = (await book(plan._id)).body.reservation;
    const invoice = (await call('GET', `/api/invoices/reservation/${reservation._id}`)).body.invoice;
    assert.equal(invoice.lineItems.length, 1);
  });

  test('SST applies to the room and taxable packages but not to untaxed ones', async () => {
    const taxed = await makePackage({ price: 10, posting: 'per_night', taxable: true });
    const free = await makePackage({ price: 20, posting: 'per_night', taxable: false, name: 'Newspaper' });
    const plan = await makePlan([taxed._id, free._id]);
    await db.update(s.hotelSettings).set({ sstRate: 8 });
    try {
      const reservation = (await book(plan._id, 2)).body.reservation;
      const invoice = (await call('GET', `/api/invoices/reservation/${reservation._id}`)).body.invoice;
      assert.equal(invoice.subtotal, 260);        // 200 room + 20 + 40
      assert.equal(invoice.sstAmount, 17.6);      // 8% of 200 room + 20 taxable
      assert.equal(invoice.total, 277.6);
    } finally { await db.update(s.hotelSettings).set({ sstRate: 0 }); }
  });
});

describe('packages are kept as they were when the stay was booked', () => {
  const invoiceOf = async (reservation) => (await call('GET', `/api/invoices/reservation/${reservation._id}`)).body.invoice;

  test('a later price change does not reach an existing booking', async () => {
    const pkg = await makePackage({ price: 15, posting: 'per_person' });
    const plan = await makePlan([pkg._id]);
    const reservation = (await book(plan._id, 2, '2031-05-10', '2031-05-12')).body.reservation;
    await call('PUT', `/api/packages/${pkg._id}`, { body: { price: 99 } });
    const invoice = await invoiceOf(reservation);
    assert.deepEqual(invoice.lineItems.map((l) => [l.description, l.unitPrice, l.total]).slice(1), [['Breakfast', 15, 60]]);
  });

  test('a package added to the plan afterwards is not charged to a booking made before it', async () => {
    const plan = await makePlan();
    const reservation = (await book(plan._id, 2, '2031-05-14', '2031-05-16')).body.reservation;
    const added = await makePackage({ price: 20, posting: 'per_night' });
    await call('PUT', `/api/rate-plans/${plan._id}/packages`, { body: { packageIds: [added._id] } });
    assert.equal((await invoiceOf(reservation)).lineItems.length, 1);
  });

  test('moving the booking to another plan takes that plan\'s packages', async () => {
    const pkg = await makePackage({ price: 30, posting: 'per_stay', name: 'Welcome drink' });
    const withPackage = await makePlan([pkg._id]);
    const plain = await makePlan();
    const reservation = (await book(plain._id, 2, '2031-05-18', '2031-05-20')).body.reservation;
    const res = await call('PATCH', `/api/reservation-list/${reservation._id}`, { body: { ratePlanId: withPackage._id } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual((await invoiceOf(reservation)).lineItems.map((l) => l.description).slice(1), ['Welcome drink']);
  });
});

