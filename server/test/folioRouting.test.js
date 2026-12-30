// A stay can be billed to more than one window: its room block and each folio extra are routed to the guest's
// window (the default) or to a company window, and every window's invoice is the sum of what is routed to it.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { eq, inArray, like } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs, pinNoTaxes } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');

const PORT = 5128;
const startedAt = new Date();
const surname = 'Winroute';
const tag = 'ZZRoute';
let server, db, admin, staff, adminCookie, staffCookie, guest, roomType, company, otherCompany, restoreTaxes, nextRoom = 99881;

const cookieFor = (u) => `accessToken=${jwt.sign({ id: u.id, email: u.email, role: u.role }, process.env.JWT_SECRET, { expiresIn: '10m' })}`;
const call = async (method, path, { body, cookie = adminCookie } = {}) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};
let day = 1;
const book = async () => {
  const key = (n) => new Date(Date.UTC(2035, 4, 1 + n)).toISOString().slice(0, 10);
  const from = key(day), to = key(day + 2);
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
const addCharge = async (r, amount, description = 'Minibar') => {
  const res = await call('POST', '/api/folio', { body: { reservationId: r._id, description, amount, category: 'Minibar' } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.charge;
};
const windowsOf = async (r) => (await call('GET', `/api/folio-windows?reservationId=${r._id}`)).body.windows;
const companyWindow = async (r, c = company) => {
  const res = await call('POST', '/api/folio-windows', { body: { reservationId: r._id, companyId: c.id } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.window;
};
const invoiceOfWindow = async (w) => (await call('GET', `/api/invoices/window/${w._id}`)).body.invoice;
const guestInvoice = async (r) => (await call('GET', `/api/invoices/reservation/${r._id}`)).body.invoice;
const lines = (inv) => inv.lineItems.map((l) => l.description);

const removeFixtures = async () => {
  const people = await db.select({ id: s.guests.id }).from(s.guests).where(eq(s.guests.lastName, surname));
  if (people.length) {
    const stays = await db.select({ id: s.reservations.id }).from(s.reservations).where(inArray(s.reservations.customerId, people.map((p) => p.id)));
    const ids = stays.map((r) => r.id);
    if (ids.length) {
      await db.update(s.rooms).set({ currentReservationId: null }).where(inArray(s.rooms.currentReservationId, ids));
      await db.delete(s.folios).where(inArray(s.folios.reservationId, ids));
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
  for (const u of await db.select().from(s.users).where(eq(s.users.email, 'winroute@example.com'))) {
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
  [staff] = await db.insert(s.users).values({ fname: 'Route', lname: 'Staff', email: 'winroute@example.com', role: 'User', password: await bcrypt.hash('Password@123', 10) }).returning();
  adminCookie = cookieFor(admin);
  staffCookie = cookieFor(staff);
  restoreTaxes = await pinNoTaxes(db, s.hotelSettings);
  [guest] = await db.insert(s.guests).values({
    customerId: 'CWINRT', firstName: 'Route', lastName: surname, phone: '0100000014', email: 'winroute@example.com',
    identification: 'WR-1', dateOfBirth: new Date('1990-01-01'), nationality: 'Malaysia', address: 'Test',
  }).returning();
  [roomType] = await db.insert(s.roomDetails).values({ name: `${surname} Standard`, description: 'Test', price: 100 }).returning();
  await db.insert(s.rooms).values(Array.from({ length: 10 }, (_, i) => ({ roomNumber: 99871 + i, roomTypeId: roomType.id, roomStatus: 'Vacant' })));
  [company] = await db.insert(s.companies).values({ name: `${tag} Corp` }).returning();
  [otherCompany] = await db.insert(s.companies).values({ name: `${tag} Off`, active: false }).returning();
  server = await startServer(PORT);
});

after(async () => {
  if (server) await stopServer(server);
  await new Promise((resolve) => setTimeout(resolve, 500));
  await restoreTaxes?.();
  await removeFixtures();
  await forgetAnonymousLogs(db, startedAt);
  await closeDb();
});

describe('the windows of a stay', () => {
  test('a stay lists its guest window, with the room block and the invoice', async () => {
    const r = await book();
    assert.equal((await windowsOf(r))[0].invoice, null, 'no invoice until one is asked for');
    await guestInvoice(r);
    const list = await windowsOf(r);
    assert.equal(list.length, 1);
    assert.equal(list[0].billTo, 'guest');
    assert.equal(list[0].roomBlock, true);
    assert.equal(list[0].invoice.total, 200);
  });

  test('a company window can be added, once per company, by anyone signed in', async () => {
    const r = await book();
    const made = await call('POST', '/api/folio-windows', { cookie: staffCookie, body: { reservationId: r._id, companyId: company.id } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal(made.body.window.billTo, 'company');
    assert.equal(made.body.window.company.name, `${tag} Corp`);
    assert.equal(made.body.window.roomBlock, false);
    assert.equal(made.body.window.invoice, null);
    assert.equal((await call('POST', '/api/folio-windows', { body: { reservationId: r._id, companyId: company.id } })).status, 409);
    assert.equal((await windowsOf(r)).length, 2);
  });

  test('an unknown or switched-off company, or a missing stay, is refused', async () => {
    const r = await book();
    const ghost = '00000000-0000-4000-8000-000000000000';
    assert.equal((await call('POST', '/api/folio-windows', { body: { reservationId: r._id, companyId: ghost } })).status, 404);
    assert.equal((await call('POST', '/api/folio-windows', { body: { reservationId: r._id, companyId: otherCompany.id } })).status, 400);
    assert.equal((await call('POST', '/api/folio-windows', { body: { reservationId: ghost, companyId: company.id } })).status, 404);
    assert.equal((await call('POST', '/api/folio-windows', { body: { reservationId: r._id } })).status, 400);
  });

  test('a company window gets its own invoice, asked for the first time or again', async () => {
    const r = await book();
    const w = await companyWindow(r);
    const first = await invoiceOfWindow(w);
    assert.equal(first.total, 0);
    assert.equal(first.status, 'paid');
    assert.equal((await invoiceOfWindow(w))._id, first._id);
    assert.notEqual(first._id, (await guestInvoice(r))._id);
  });
});

describe('a folio extra', () => {
  test('moves to the company window and leaves the guest\'s invoice', async () => {
    const r = await book();
    const charge = await addCharge(r, 50, 'Dinner');
    const w = await companyWindow(r);
    assert.equal((await guestInvoice(r)).total, 250);
    const moved = await call('POST', `/api/folio/${charge._id}/move`, { body: { windowId: w._id } });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    const company$ = await invoiceOfWindow(w);
    assert.deepEqual(lines(company$), ['Minibar: Dinner']);
    assert.equal(company$.total, 50);
    const guest$ = await guestInvoice(r);
    assert.equal(guest$.total, 200);
    assert.ok(!lines(guest$).includes('Minibar: Dinner'));
  });

  test('moves back to the guest by naming the guest window', async () => {
    const r = await book();
    const charge = await addCharge(r, 40);
    const w = await companyWindow(r);
    await call('POST', `/api/folio/${charge._id}/move`, { body: { windowId: w._id } });
    const guestWin = (await windowsOf(r)).find((x) => x.billTo === 'guest');
    assert.equal((await call('POST', `/api/folio/${charge._id}/move`, { body: { windowId: guestWin._id } })).status, 200);
    assert.equal((await guestInvoice(r)).total, 240);
    assert.equal((await invoiceOfWindow(w)).total, 0);
  });

  test('can be split, and the two parts add up to what it was', async () => {
    const r = await book();
    const charge = await addCharge(r, 100, 'Banquet');
    const w = await companyWindow(r);
    const split = await call('POST', `/api/folio/${charge._id}/split`, { body: { amount: 30.5, windowId: w._id } });
    assert.equal(split.status, 200, JSON.stringify(split.body));
    assert.equal(split.body.charge.amount, 69.5);
    assert.equal(split.body.moved.amount, 30.5);
    assert.equal((await invoiceOfWindow(w)).total, 30.5);
    assert.equal((await guestInvoice(r)).total, 269.5);
    const rows = await db.select().from(s.folios).where(eq(s.folios.reservationId, r._id));
    assert.equal(rows.reduce((sum, f) => sum + f.amount, 0), 100);
  });

  test('cannot be split into nothing, into everything, or into a negative', async () => {
    const r = await book();
    const charge = await addCharge(r, 100);
    const w = await companyWindow(r);
    for (const amount of [0, -5, 100, 150, 'abc', null]) {
      const res = await call('POST', `/api/folio/${charge._id}/split`, { body: { amount, windowId: w._id } });
      assert.equal(res.status, 400, `amount ${amount}`);
    }
    assert.equal((await db.select().from(s.folios).where(eq(s.folios.reservationId, r._id))).length, 1);
  });

  test('cannot be sent to the window of another stay, or to one that does not exist', async () => {
    const a = await book();
    const b = await book();
    const charge = await addCharge(a, 20);
    const foreign = await companyWindow(b);
    assert.equal((await call('POST', `/api/folio/${charge._id}/move`, { body: { windowId: foreign._id } })).status, 400);
    assert.equal((await call('POST', `/api/folio/${charge._id}/move`, { body: { windowId: '00000000-0000-4000-8000-000000000000' } })).status, 400);
    assert.equal((await call('POST', '/api/folio/00000000-0000-4000-8000-000000000000/move', { body: { windowId: foreign._id } })).status, 404);
  });

  test('a charge posted later still goes to the guest', async () => {
    const r = await book();
    await companyWindow(r);
    await addCharge(r, 25, 'Late snack');
    assert.equal((await guestInvoice(r)).total, 225);
  });
});

describe('the room block', () => {
  test('moves to the company with its taxes, and back', async () => {
    await db.update(s.hotelSettings).set({ sstRate: 8 });
    try {
      const r = await book();
      const w = await companyWindow(r);
      assert.equal((await guestInvoice(r)).sstAmount, 16);
      const moved = await call('PUT', `/api/reservation-list/${r._id}/room-window`, { body: { windowId: w._id } });
      assert.equal(moved.status, 200, JSON.stringify(moved.body));
      const company$ = await invoiceOfWindow(w);
      assert.equal(company$.subtotal, 200);
      assert.equal(company$.sstAmount, 16);
      assert.equal(company$.total, 216);
      const guest$ = await guestInvoice(r);
      assert.equal(guest$.total, 0);
      assert.equal(guest$.sstAmount, 0);
      const listed = await windowsOf(r);
      assert.equal(listed.find((x) => x.billTo === 'company').roomBlock, true);
      assert.equal(listed.find((x) => x.billTo === 'guest').roomBlock, false);

      const guestWin = listed.find((x) => x.billTo === 'guest');
      assert.equal((await call('PUT', `/api/reservation-list/${r._id}/room-window`, { body: { windowId: guestWin._id } })).status, 200);
      assert.equal((await guestInvoice(r)).total, 216);
      assert.equal((await invoiceOfWindow(w)).total, 0);
    } finally {
      await db.update(s.hotelSettings).set({ sstRate: 0 });
    }
  });

  test('extras stay with the guest when only the room moves', async () => {
    const r = await book();
    await addCharge(r, 60, 'Spa');
    const w = await companyWindow(r);
    await call('PUT', `/api/reservation-list/${r._id}/room-window`, { body: { windowId: w._id } });
    assert.deepEqual(lines(await guestInvoice(r)), ['Minibar: Spa']);
    assert.equal((await invoiceOfWindow(w)).total, 200);
  });

  test('a company paying the room does not hold up the guest\'s check-out, and the guest\'s own bill still does', async () => {
    const r = await checkedIn();
    const w = await companyWindow(r);
    await call('PUT', `/api/reservation-list/${r._id}/room-window`, { body: { windowId: w._id } });
    const extra = await addCharge(r, 30, 'Parking');
    await guestInvoice(r);
    const blocked = await call('PUT', `/api/reservation-list/${r._id}/check-out`);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.code, 'UNPAID_BALANCE');
    const inv = await guestInvoice(r);
    assert.equal(inv.total, 30);
    assert.equal((await call('POST', `/api/invoices/${inv._id}/payment`, { body: { method: 'cash', amount: 30 } })).status, 200);
    assert.equal((await call('PUT', `/api/reservation-list/${r._id}/check-out`)).status, 200);
    assert.ok(extra);
  });

  test('is refused when the window belongs to another stay', async () => {
    const a = await book();
    const b = await book();
    const foreign = await companyWindow(b);
    assert.equal((await call('PUT', `/api/reservation-list/${a._id}/room-window`, { body: { windowId: foreign._id } })).status, 400);
  });
});

describe('who may move charges', () => {
  test('staff ask for approval, and nothing moves until an administrator agrees', async () => {
    const r = await book();
    const charge = await addCharge(r, 35, 'Gym');
    const w = await companyWindow(r);
    const asked = await call('POST', `/api/folio/${charge._id}/move`, { cookie: staffCookie, body: { windowId: w._id } });
    assert.equal(asked.status, 202, JSON.stringify(asked.body));
    assert.equal((await db.select().from(s.folios).where(eq(s.folios.id, charge._id)))[0].windowId, null);
    const approved = await call('POST', `/api/approvals/${asked.body.approvalId}/approve`);
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    assert.equal((await db.select().from(s.folios).where(eq(s.folios.id, charge._id)))[0].windowId, w._id);
    assert.equal((await invoiceOfWindow(w)).total, 35);
  });
});

describe('what has already been paid', () => {
  test('a charge cannot leave an invoice that has been paid for it', async () => {
    const r = await book();
    const charge = await addCharge(r, 80, 'Wine');
    const inv = await guestInvoice(r);
    assert.equal(inv.total, 280);
    assert.equal((await call('POST', `/api/invoices/${inv._id}/payment`, { body: { method: 'cash', amount: 280 } })).status, 200);
    const w = await companyWindow(r);
    const refused = await call('POST', `/api/folio/${charge._id}/move`, { body: { windowId: w._id } });
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.match(refused.body.message, /paid/i);
    assert.equal((await guestInvoice(r)).total, 280);
    const [row] = await db.select().from(s.folios).where(eq(s.folios.id, charge._id));
    assert.equal(row.windowId, null);
  });

  test('a charge can leave an invoice when what was paid still fits', async () => {
    const r = await book();
    const charge = await addCharge(r, 80, 'Wine');
    const inv = await guestInvoice(r);
    assert.equal((await call('POST', `/api/invoices/${inv._id}/payment`, { body: { method: 'cash', amount: 150 } })).status, 200);
    const w = await companyWindow(r);
    assert.equal((await call('POST', `/api/folio/${charge._id}/move`, { body: { windowId: w._id } })).status, 200);
    const after$ = await guestInvoice(r);
    assert.equal(after$.total, 200);
    assert.equal(after$.balance, 50);
    assert.equal(after$.status, 'partial');
  });

  test('a voided invoice cannot take or give charges', async () => {
    const r = await book();
    const first = await addCharge(r, 10, 'First');
    const second = await addCharge(r, 15, 'Second');
    const w = await companyWindow(r);
    assert.equal((await call('POST', `/api/folio/${first._id}/move`, { body: { windowId: w._id } })).status, 200);
    const inv = await invoiceOfWindow(w);
    assert.equal((await call('PUT', `/api/invoices/${inv._id}/void`)).status, 200);
    assert.equal((await call('POST', `/api/folio/${second._id}/move`, { body: { windowId: w._id } })).status, 409);
    assert.equal((await call('POST', `/api/folio/${first._id}/move`, { body: { windowId: (await windowsOf(r)).find((x) => x.billTo === 'guest')._id } })).status, 409);
  });
});

describe('removing a window', () => {
  test('sends its charges and room block back to the guest', async () => {
    const r = await book();
    const charge = await addCharge(r, 45);
    const w = await companyWindow(r);
    await call('POST', `/api/folio/${charge._id}/move`, { body: { windowId: w._id } });
    await call('PUT', `/api/reservation-list/${r._id}/room-window`, { body: { windowId: w._id } });
    await invoiceOfWindow(w);
    const gone = await call('DELETE', `/api/folio-windows/${w._id}`);
    assert.equal(gone.status, 200, JSON.stringify(gone.body));
    assert.equal((await windowsOf(r)).length, 1);
    assert.equal((await guestInvoice(r)).total, 245);
    const [stay] = await db.select().from(s.reservations).where(eq(s.reservations.id, r._id));
    assert.equal(stay.roomWindowId, null);
    assert.equal((await db.select().from(s.invoices).where(eq(s.invoices.reservationId, r._id))).length, 1);
  });

  test('is refused once a payment has been taken on it, and the guest window can never be removed', async () => {
    const r = await book();
    const charge = await addCharge(r, 45);
    const w = await companyWindow(r);
    await call('POST', `/api/folio/${charge._id}/move`, { body: { windowId: w._id } });
    const inv = await invoiceOfWindow(w);
    assert.equal((await call('POST', `/api/invoices/${inv._id}/payment`, { body: { method: 'bank_transfer', amount: 20, reference: 'REF1' } })).status, 200);
    assert.equal((await call('DELETE', `/api/folio-windows/${w._id}`)).status, 409);
    const guestWin = (await windowsOf(r)).find((x) => x.billTo === 'guest');
    assert.equal((await call('DELETE', `/api/folio-windows/${guestWin._id}`)).status, 400);
  });
});

describe('a company\'s invoice', () => {
  test('is not emailed to the guest', async () => {
    const r = await book();
    const w = await companyWindow(r);
    const inv = await invoiceOfWindow(w);
    const sent = await call('POST', `/api/invoices/${inv._id}/send`);
    assert.equal(sent.status, 400);
    assert.match(sent.body.message, /billing email/i);
  });
});
