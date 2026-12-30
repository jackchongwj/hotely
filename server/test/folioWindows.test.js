// A stay's bills are folio windows. Every invoice hangs off one; the guest's window is made with the invoice,
// legacy invoices with no window still count as the guest's, and only a guest window can hold up check-out.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { and, eq, inArray, like } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');

const PORT = 5127;
const startedAt = new Date();
const surname = 'Winfolio';
const tag = 'ZZWin';
let server, db, admin, staff, adminCookie, guest, roomType, company, nextRoom = 99981;

const cookieFor = (u) => `accessToken=${jwt.sign({ id: u.id, email: u.email, role: u.role }, process.env.JWT_SECRET, { expiresIn: '10m' })}`;
const call = async (method, path, { body, cookie = adminCookie } = {}) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};
let day = 1;
const book = async () => {
  const from = `2035-03-${String(day).padStart(2, '0')}`, to = `2035-03-${String(day + 2).padStart(2, '0')}`;
  day += 3;
  const res = await call('POST', '/api/reservation-list', { body: { customerId: guest.customerId, roomType: roomType.id, arrivalDate: from, departureDate: to, numAdults: 2, numChildren: 0, daysOfStay: 2, bookingChannel: 'Phone' } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.reservation;
};
const checkedIn = async () => {
  const r = await book();
  const [room] = await db.insert(s.rooms).values({ roomNumber: nextRoom++, roomTypeId: roomType.id, roomStatus: 'Vacant' }).returning();
  assert.equal((await call('PUT', `/api/reservation-list/${r._id}/check-in`, { body: { roomId: room.id } })).status, 200);
  return r;
};
const invoiceOf = async (r) => (await call('GET', `/api/invoices/reservation/${r._id}`)).body.invoice;
const pay = (inv) => call('POST', `/api/invoices/${inv._id}/payment`, { body: { method: 'cash', amount: inv.total } });
// An invoice for a second bill of the same stay, put in place directly because the API for it comes later.
const secondBill = async (r, { balance, billTo = 'company' }) => {
  const [win] = await db.insert(s.folioWindows).values({ reservationId: r._id, billTo, companyId: billTo === 'company' ? company.id : null, label: 'Company' }).returning();
  const [inv] = await db.insert(s.invoices).values({ windowId: win.id, reservationId: r._id, guestId: guest.id, subtotal: balance, total: balance, balance, status: 'draft' }).returning();
  return { win, inv };
};

const removeFixtures = async () => {
  const people = await db.select({ id: s.guests.id }).from(s.guests).where(eq(s.guests.lastName, surname));
  if (people.length) {
    const stays = await db.select({ id: s.reservations.id }).from(s.reservations).where(inArray(s.reservations.customerId, people.map((p) => p.id)));
    const ids = stays.map((r) => r.id);
    if (ids.length) {
      await db.update(s.rooms).set({ currentReservationId: null }).where(inArray(s.rooms.currentReservationId, ids));
      await db.delete(s.invoices).where(inArray(s.invoices.reservationId, ids));
      await db.delete(s.reservations).where(inArray(s.reservations.id, ids));
    }
  }
  const types = await db.select().from(s.roomDetails).where(like(s.roomDetails.name, `${surname}%`));
  if (types.length) {
    const typeIds = types.map((t) => t.id);
    const roomIds = (await db.select({ id: s.rooms.id }).from(s.rooms).where(inArray(s.rooms.roomTypeId, typeIds))).map((r) => r.id);
    if (roomIds.length) await db.delete(s.housekeeping).where(inArray(s.housekeeping.roomId, roomIds));
    await db.delete(s.rooms).where(inArray(s.rooms.roomTypeId, typeIds));
    await db.delete(s.roomDetails).where(inArray(s.roomDetails.id, typeIds));
  }
  await db.delete(s.companies).where(like(s.companies.name, `${tag}%`));
  await db.delete(s.guests).where(eq(s.guests.lastName, surname));
  await db.delete(s.notifications).where(like(s.notifications.message, `%${surname}%`));
  for (const u of await db.select().from(s.users).where(eq(s.users.email, 'winfolio@example.com'))) {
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
  [staff] = await db.insert(s.users).values({ fname: 'Win', lname: 'Staff', email: 'winfolio@example.com', role: 'User', password: await bcrypt.hash('Password@123', 10) }).returning();
  adminCookie = cookieFor(admin);
  [guest] = await db.insert(s.guests).values({
    customerId: 'CWINFO', firstName: 'Win', lastName: surname, phone: '0100000013', email: 'winfolio@example.com',
    identification: 'WF-1', dateOfBirth: new Date('1990-01-01'), nationality: 'Malaysia', address: 'Test',
  }).returning();
  [roomType] = await db.insert(s.roomDetails).values({ name: `${surname} Standard`, description: 'Test', price: 100 }).returning();
  await db.insert(s.rooms).values(Array.from({ length: 10 }, (_, i) => ({ roomNumber: 99971 + i, roomTypeId: roomType.id, roomStatus: 'Vacant' })));
  [company] = await db.insert(s.companies).values({ name: `${tag} Corp` }).returning();
  server = await startServer(PORT);
});

after(async () => {
  if (server) await stopServer(server);
  await new Promise((resolve) => setTimeout(resolve, 500));
  await removeFixtures();
  await forgetAnonymousLogs(db, startedAt);
  await closeDb();
});

describe('the guest window', () => {
  test('an invoice is attached to its stay\'s guest window', async () => {
    const r = await book();
    const inv = await invoiceOf(r);
    const [row] = await db.select().from(s.invoices).where(eq(s.invoices.id, inv._id));
    assert.ok(row.windowId, 'invoice has a window');
    const [win] = await db.select().from(s.folioWindows).where(eq(s.folioWindows.id, row.windowId));
    assert.equal(win.billTo, 'guest');
    assert.equal(win.reservationId, r._id);
  });

  test('asking for the invoice again, even all at once, makes one invoice and one window', async () => {
    const r = await book();
    const answers = await Promise.all([1, 2, 3].map(() => call('GET', `/api/invoices/reservation/${r._id}`)));
    assert.ok(answers.every((a) => a.status === 200 || a.status === 201), JSON.stringify(answers.map((a) => a.status)));
    assert.equal(new Set(answers.map((a) => a.body.invoice._id)).size, 1);
    assert.equal((await db.select().from(s.folioWindows).where(eq(s.folioWindows.reservationId, r._id))).length, 1);
    assert.equal((await db.select().from(s.invoices).where(eq(s.invoices.reservationId, r._id))).length, 1);
  });

  test('an invoice made before windows existed still counts as the guest\'s', async () => {
    const r = await checkedIn();
    const inv = await invoiceOf(r);
    await db.update(s.invoices).set({ windowId: null }).where(eq(s.invoices.id, inv._id));
    const blocked = await call('PUT', `/api/reservation-list/${r._id}/check-out`);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.code, 'UNPAID_BALANCE');
    assert.equal((await call('GET', `/api/invoices/reservation/${r._id}`)).body.invoice._id, inv._id);
    assert.equal((await pay(inv)).status, 200);
    assert.equal((await call('PUT', `/api/reservation-list/${r._id}/check-out`)).status, 200);
  });

  test('deleting a stay takes its windows with it', async () => {
    const r = await book();
    await invoiceOf(r);
    await db.delete(s.invoices).where(eq(s.invoices.reservationId, r._id));
    await db.delete(s.reservations).where(eq(s.reservations.id, r._id));
    assert.equal((await db.select().from(s.folioWindows).where(eq(s.folioWindows.reservationId, r._id))).length, 0);
  });
});

describe('check-out and a second bill', () => {
  test('an open company window does not stop check-out once the guest\'s own window is paid', async () => {
    const r = await checkedIn();
    await pay(await invoiceOf(r));
    await secondBill(r, { balance: 500 });
    const out = await call('PUT', `/api/reservation-list/${r._id}/check-out`);
    assert.equal(out.status, 200, JSON.stringify(out.body));
  });

  test('the guest\'s window still stops check-out when only the company\'s is paid', async () => {
    const r = await checkedIn();
    const inv = await invoiceOf(r);
    const { inv: other } = await secondBill(r, { balance: 500 });
    await db.update(s.invoices).set({ balance: 0, amountPaid: 500, status: 'paid' }).where(eq(s.invoices.id, other.id));
    const out = await call('PUT', `/api/reservation-list/${r._id}/check-out`);
    assert.equal(out.status, 409);
    assert.equal(out.body.code, 'UNPAID_BALANCE');
    assert.equal(out.body.invoiceId, inv._id);
  });

  test('the invoice of a stay means its guest window, not a company one', async () => {
    const r = await book();
    const inv = await invoiceOf(r);
    await secondBill(r, { balance: 80 });
    assert.equal((await call('GET', `/api/invoices/reservation/${r._id}`)).body.invoice._id, inv._id);
  });
});
