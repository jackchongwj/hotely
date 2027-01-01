// Staff changes to money, deletions and reservations wait for an administrator.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import { eq, inArray, like, or } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');

const PORT = 5094;
const base = `http://localhost:${PORT}`;
const staffEmail = 'approvals-test@example.com';
const surname = 'Approvaltest';
const startedAt = new Date();
let server, db, admin, staff, guest;

const as = (user) => `accessToken=${jwt.sign({ id: user.id, email: user.email }, process.env.JWT_SECRET, { expiresIn: '5m' })}`;
const call = async (user, method, path, body) => {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(user && { Cookie: as(user) }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const guestRow = async () => (await db.select().from(s.guests).where(eq(s.guests.id, guest.id)))[0];
const fresh = () => db.update(s.guests).set({ isDeleted: false }).where(eq(s.guests.id, guest.id));
const hold = async () => (await call(staff, 'DELETE', `/api/guests/${guest.id}`)).body.approvalId;

const clean = async () => {
  const [u] = await db.select().from(s.users).where(eq(s.users.email, staffEmail));
  if (u) {
    await db.delete(s.activityLogs).where(eq(s.activityLogs.userId, u.id));
    await db.delete(s.approvalRequests).where(eq(s.approvalRequests.requestedById, u.id));
  }
  await db.delete(s.activityLogs).where(like(s.activityLogs.description, `%${surname}%`));
  await db.delete(s.guests).where(eq(s.guests.lastName, surname));
  if (u) {
    await db.delete(s.notifications).where(eq(s.notifications.userId, u.id));
    await db.delete(s.users).where(eq(s.users.id, u.id));
  }
};

before(async () => {
  db = getDb();
  await clean();
  [admin] = await db.select().from(s.users).where(eq(s.users.role, 'Administrator'));
  [staff] = await db.insert(s.users).values({ fname: 'Approvals', lname: 'Test', email: staffEmail, role: 'User', password: await bcrypt.hash('x', 4) }).returning();
  server = await startServer(PORT);
});

after(async () => {
  if (server) await stopServer(server);
  await new Promise((r) => setTimeout(r, 500));
  await clean();
  await forgetAnonymousLogs(getDb(), startedAt);
  await closeDb();
});

const newGuest = async () => {
  [guest] = await db.insert(s.guests).values({
    customerId: 'CAPPR', firstName: 'Held', lastName: surname, phone: '0100000001', email: 'held@example.com',
    identification: 'APPR-1', dateOfBirth: new Date('1990-01-01'), nationality: 'Malaysia', address: 'Test',
  }).returning();
};

describe('holding a staff change', () => {
  before(newGuest);

  test('a staff delete is held and nothing changes', async () => {
    const res = await call(staff, 'DELETE', `/api/guests/${guest.id}`);
    assert.equal(res.status, 202);
    assert.equal(res.body.pending, true);
    assert.ok(res.body.approvalId);
    assert.equal((await guestRow()).isDeleted, false);
    const [row] = await db.select().from(s.approvalRequests).where(eq(s.approvalRequests.id, res.body.approvalId));
    assert.equal(row.status, 'pending');
    assert.equal(row.requestedById, staff.id);
    assert.equal(row.method, 'DELETE');
  });

  test('staff see only their own requests, administrators see all', async () => {
    const mine = await call(staff, 'GET', '/api/approvals');
    assert.ok(mine.body.approvals.length >= 1);
    assert.ok(mine.body.approvals.every((a) => a.requestedBy._id === staff.id));
    const all = await call(admin, 'GET', '/api/approvals?status=pending');
    assert.ok(all.body.approvals.some((a) => a.requestedBy._id === staff.id));
  });

  test('staff cannot approve or reject', async () => {
    const id = await hold();
    assert.equal((await call(staff, 'POST', `/api/approvals/${id}/approve`)).status, 403);
    assert.equal((await call(staff, 'POST', `/api/approvals/${id}/reject`, { note: 'no' })).status, 403);
    assert.equal((await guestRow()).isDeleted, false);
  });

  test('every held route holds, and creating or checking in is not held', async () => {
    const ghost = '00000000-0000-0000-0000-000000000000';
    const held = [
      ['PUT', `/api/reservation-list/${ghost}`], ['PATCH', `/api/reservation-list/${ghost}`],
      ['PUT', `/api/reservation-list/${ghost}/extend`], ['PATCH', `/api/reservation-list/${ghost}/no-show`],
      ['POST', `/api/invoices/${ghost}/payment`], ['POST', '/api/folio'], ['DELETE', `/api/folio/${ghost}`],
      ['POST', `/api/folio/${ghost}/move`], ['POST', `/api/folio/${ghost}/split`], ['PUT', `/api/reservation-list/${ghost}/room-window`], ['POST', `/api/reservation-list/${ghost}/transfer-to-company`], ['POST', `/api/companies/${ghost}/payments`], ['DELETE', `/api/folio-windows/${ghost}`],
      ['DELETE', `/api/guests/${ghost}`], ['DELETE', `/api/guests/${ghost}/documents/${ghost}`],
      ['DELETE', `/api/room-rack/${ghost}`], ['DELETE', `/api/housekeeping/${ghost}`],
      ['DELETE', `/api/inventory/${ghost}`], ['DELETE', `/api/announcements/${ghost}`],
    ];
    for (const [method, path] of held) assert.equal((await call(staff, method, path, {})).status, 202, `${method} ${path}`);
    assert.notEqual((await call(staff, 'PUT', `/api/reservation-list/${ghost}/check-in`, {})).status, 202);
  });
});

describe('deciding', () => {

  test('approving applies the change as the requester and is logged', async () => {
    await fresh();
    const id = await hold();
    const res = await call(admin, 'POST', `/api/approvals/${id}/approve`);
    assert.equal(res.status, 200);
    assert.equal(res.body.approval.status, 'approved');
    assert.equal(res.body.approval.resultStatus, 200);
    assert.equal((await guestRow()).isDeleted, true);
    await new Promise((r) => setTimeout(r, 400));
    const logs = await db.select().from(s.activityLogs).where(eq(s.activityLogs.approvalId, id));
    assert.ok(logs.length >= 1);
  });

  test('an approval cannot be used twice', async () => {
    await fresh();
    const id = await hold();
    assert.equal((await call(admin, 'POST', `/api/approvals/${id}/approve`)).status, 200);
    assert.equal((await call(admin, 'POST', `/api/approvals/${id}/approve`)).status, 409);
    assert.equal((await call(admin, 'POST', `/api/approvals/${id}/reject`, {})).status, 409);
  });

  test('rejecting leaves the data alone and keeps the note', async () => {
    await fresh();
    const id = await hold();
    const res = await call(admin, 'POST', `/api/approvals/${id}/reject`, { note: 'Guest has an open stay' });
    assert.equal(res.status, 200);
    assert.equal(res.body.approval.status, 'rejected');
    assert.equal(res.body.approval.reviewNote, 'Guest has an open stay');
    assert.equal((await guestRow()).isDeleted, false);
  });

  test('an administrator applies the same change immediately', async () => {
    await fresh();
    const res = await call(admin, 'DELETE', `/api/guests/${guest.id}`);
    assert.equal(res.status, 200);
    assert.equal((await guestRow()).isDeleted, true);
  });
});
