// A master folio is a named company window with no stay of its own. Several stays booked to the same company can send their
// room block and extras to it, and it gets one invoice made of all of them, billed to the company.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { eq, inArray, like } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs, pinNoTaxes } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');
const { refreshInvoice } = await import('../controllers/invoice.controller.js');

const PORT = 5129;
const startedAt = new Date();
const surname = 'Winmaster';
const tag = 'ZZMaster';
let server, db, admin, adminCookie, local, foreigner, roomType, company, rival, restoreTaxes, nextRoom = 99781;

const cookieFor = (u) => `accessToken=${jwt.sign({ id: u.id, email: u.email, role: u.role }, process.env.JWT_SECRET, { expiresIn: '10m' })}`;
const call = async (method, path, { body, cookie = adminCookie } = {}) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};
let day = 1;
const book = async ({ who = local, companyId = company.id } = {}) => {
  const key = (n) => new Date(Date.UTC(2036, 0, 1 + n)).toISOString().slice(0, 10);
  const from = key(day), to = key(day + 2);
  day += 3;
  const res = await call('POST', '/api/reservation-list', { body: { customerId: who.customerId, roomType: roomType.id, arrivalDate: from, departureDate: to, numAdults: 2, numChildren: 0, daysOfStay: 2, bookingChannel: 'Phone', ...(companyId ? { companyId } : {}) } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.reservation;
};
const checkedIn = async (opts) => {
  const r = await book(opts);
  const [room] = await db.insert(s.rooms).values({ roomNumber: nextRoom++, roomTypeId: roomType.id, roomStatus: 'Vacant' }).returning();
  assert.equal((await call('PUT', `/api/reservation-list/${r._id}/check-in`, { body: { roomId: room.id } })).status, 200);
  return r;
};
let masterNo = 1;
const master = async (c = company, label = `${tag} event ${masterNo++}`) => {
  const res = await call('POST', '/api/folio-windows', { body: { companyId: c.id, label } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.window;
};
const addCharge = async (r, amount, description = 'Dinner') => {
  const res = await call('POST', '/api/folio', { body: { reservationId: r._id, description, amount, category: 'Room Service' } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.charge;
};
const roomTo = (r, w) => call('PUT', `/api/reservation-list/${r._id}/room-window`, { body: { windowId: w._id } });
const chargeTo = (c, w) => call('POST', `/api/folio/${c._id}/move`, { body: { windowId: w._id } });
const invoiceOfWindow = async (w) => (await call('GET', `/api/invoices/window/${w._id}`)).body.invoice;
const guestInvoice = async (r) => (await call('GET', `/api/invoices/reservation/${r._id}`)).body.invoice;
const windowsOf = async (r) => (await call('GET', `/api/folio-windows?reservationId=${r._id}`)).body.windows;
const guestWindowOf = async (r) => (await windowsOf(r)).find((w) => w.billTo === 'guest');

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
  const owned = await db.select({ id: s.companies.id }).from(s.companies).where(like(s.companies.name, `${tag}%`));
  if (owned.length) {
    const wins = (await db.select({ id: s.folioWindows.id }).from(s.folioWindows).where(inArray(s.folioWindows.companyId, owned.map((c) => c.id)))).map((w) => w.id);
    if (wins.length) {
      await db.delete(s.invoices).where(inArray(s.invoices.windowId, wins));
      await db.delete(s.folioWindows).where(inArray(s.folioWindows.id, wins));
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
};

before(async () => {
  db = getDb();
  await removeFixtures();
  [admin] = await db.select().from(s.users).where(eq(s.users.role, 'Administrator'));
  adminCookie = cookieFor(admin);
  restoreTaxes = await pinNoTaxes(db, s.hotelSettings);
  const person = (n, nationality) => ({
    customerId: `CWINM${n}`, firstName: `Master${n}`, lastName: surname, phone: `010000002${n}`, email: `winmaster${n}@example.com`,
    identification: `WM-${n}`, dateOfBirth: new Date('1990-01-01'), nationality, address: 'Test',
  });
  [local] = await db.insert(s.guests).values(person(1, 'Malaysia')).returning();
  [foreigner] = await db.insert(s.guests).values(person(2, 'Singapore')).returning();
  [roomType] = await db.insert(s.roomDetails).values({ name: `${surname} Standard`, description: 'Test', price: 100 }).returning();
  await db.insert(s.rooms).values(Array.from({ length: 10 }, (_, i) => ({ roomNumber: 99771 + i, roomTypeId: roomType.id, roomStatus: 'Vacant' })));
  [company] = await db.insert(s.companies).values({ name: `${tag} Corp`, billingEmail: '' }).returning();
  [rival] = await db.insert(s.companies).values({ name: `${tag} Rival`, billingEmail: 'billing@zzmaster.example' }).returning();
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

describe('making a master folio', () => {
  test('a company can have several, each with its own name', async () => {
    const a = await master(company, `${tag} Jan conference`);
    const b = await master(company, `${tag} Feb training`);
    assert.equal(a.master, true);
    assert.equal(a.reservationId, null);
    assert.equal(a.billTo, 'company');
    assert.equal(a.company.name, `${tag} Corp`);
    assert.equal(a.label, `${tag} Jan conference`);
    assert.notEqual(a._id, b._id);
    const listed = (await call('GET', `/api/folio-windows?companyId=${company.id}`)).body.windows.map((w) => w.label);
    assert.ok(listed.includes(`${tag} Jan conference`) && listed.includes(`${tag} Feb training`));
  });

  test('two with the same name, in any letter case, are refused; another company may reuse the name', async () => {
    await master(company, `${tag} Retreat`);
    assert.equal((await call('POST', '/api/folio-windows', { body: { companyId: company.id, label: `${tag.toLowerCase()} RETREAT` } })).status, 409);
    assert.equal((await call('POST', '/api/folio-windows', { body: { companyId: rival.id, label: `${tag} Retreat` } })).status, 201);
  });

  test('it needs a name and a company that exists and is switched on', async () => {
    const ghost = '00000000-0000-4000-8000-000000000000';
    assert.equal((await call('POST', '/api/folio-windows', { body: { companyId: company.id } })).status, 400);
    assert.equal((await call('POST', '/api/folio-windows', { body: { companyId: company.id, label: '   ' } })).status, 400);
    assert.equal((await call('POST', '/api/folio-windows', { body: { companyId: ghost, label: 'x' } })).status, 404);
    const [off] = await db.insert(s.companies).values({ name: `${tag} Off`, active: false }).returning();
    assert.equal((await call('POST', '/api/folio-windows', { body: { companyId: off.id, label: 'x' } })).status, 400);
  });
});

describe('putting stays on it', () => {
  test('two stays send their rooms and an extra, and the invoice is all of it, billed to the company', async () => {
    const m = await master();
    const a = await book();
    const b = await book();
    const extra = await addCharge(a, 40, 'Banquet');
    assert.equal((await roomTo(a, m)).status, 200);
    assert.equal((await roomTo(b, m)).status, 200);
    assert.equal((await chargeTo(extra, m)).status, 200);
    const inv = await invoiceOfWindow(m);
    assert.equal(inv.total, 440);
    assert.equal(inv.reservationId, null);
    assert.equal(inv.guestId, null);
    assert.equal(inv.window.master, true);
    assert.equal(inv.company.name, `${tag} Corp`);
    const text = inv.lineItems.map((l) => l.description).join('\n');
    assert.match(text, new RegExp(a.reservationId));
    assert.match(text, new RegExp(b.reservationId));
    assert.match(text, /Banquet/);
    assert.equal((await guestInvoice(a)).total, 0);
    assert.equal((await guestInvoice(b)).total, 0);
  });

  test('each stay is taxed on its own: SST on the rooms, tourism tax only for the guest who is not Malaysian', async () => {
    await db.update(s.hotelSettings).set({ sstRate: 8, tourismTaxPerNight: 10 });
    try {
      const m = await master();
      const a = await book({ who: local });
      const b = await book({ who: foreigner });
      await roomTo(a, m);
      await roomTo(b, m);
      const inv = await invoiceOfWindow(m);
      assert.equal(inv.subtotal, 400);
      assert.equal(inv.sstAmount, 32);
      assert.equal(inv.tourismTaxAmount, 20);
      assert.equal(inv.total, 452);
    } finally {
      await db.update(s.hotelSettings).set({ sstRate: 0, tourismTaxPerNight: 0 });
    }
  });

  test('the stay lists the master folios of its company, and only those', async () => {
    const mine = await master(company);
    const theirs = await master(rival);
    const r = await book();
    const listed = await windowsOf(r);
    assert.ok(listed.some((w) => w._id === mine._id && w.master === true));
    assert.ok(!listed.some((w) => w._id === theirs._id));
    const plain = await book({ companyId: null });
    assert.ok(!(await windowsOf(plain)).some((w) => w.master));
  });

  test('a stay not booked to the company, or booked to another one, cannot use its master folio', async () => {
    const m = await master(company);
    const stranger = await book({ companyId: null });
    const other = await book({ companyId: rival.id });
    for (const r of [stranger, other]) {
      const res = await roomTo(r, m);
      assert.equal(res.status, 400, JSON.stringify(res.body));
      assert.match(res.body.message, /company|booked/i);
      const charge = await addCharge(r, 10);
      assert.equal((await chargeTo(charge, m)).status, 400);
    }
    assert.equal((await invoiceOfWindow(m)).total, 0);
  });

  test('taking a stay off it, or moving it to another master folio, updates both invoices', async () => {
    const m1 = await master();
    const m2 = await master();
    const r = await book();
    await roomTo(r, m1);
    assert.equal((await invoiceOfWindow(m1)).total, 200);
    await roomTo(r, m2);
    assert.equal((await invoiceOfWindow(m1)).total, 0);
    assert.equal((await invoiceOfWindow(m2)).total, 200);
    await roomTo(r, await guestWindowOf(r));
    assert.equal((await invoiceOfWindow(m2)).total, 0);
    assert.equal((await guestInvoice(r)).total, 200);
  });

  test('removing a charge from the folio updates the master folio it was on', async () => {
    const m = await master();
    const r = await book();
    const charge = await addCharge(r, 60, 'Minibar');
    await chargeTo(charge, m);
    assert.equal((await invoiceOfWindow(m)).total, 60);
    assert.equal((await call('DELETE', `/api/folio/${charge._id}`)).status, 200);
    assert.equal((await invoiceOfWindow(m)).total, 0);
  });

  test('refreshing the invoice, as the night audit does, picks up a charge that was routed to it', async () => {
    const m = await master();
    const r = await book();
    const inv = await invoiceOfWindow(m);
    await db.insert(s.folios).values({ reservationId: r._id, description: 'Late', amount: 25, category: 'Other', windowId: m._id });
    assert.equal(await refreshInvoice(inv._id), true);
    assert.equal((await invoiceOfWindow(m)).total, 25);
    assert.equal(await refreshInvoice(inv._id), false);
  });
});

describe('paying a master folio', () => {
  test('a company paying it does not hold up any guest\'s check-out', async () => {
    const m = await master();
    const r = await checkedIn();
    await roomTo(r, m);
    await guestInvoice(r);
    assert.equal((await invoiceOfWindow(m)).balance, 200);
    assert.equal((await call('PUT', `/api/reservation-list/${r._id}/check-out`)).status, 200);
  });

  test('a payment is recorded against it, and a stay cannot then leave it for less than was paid', async () => {
    const m = await master();
    const a = await book();
    const b = await book();
    await roomTo(a, m);
    await roomTo(b, m);
    const inv = await invoiceOfWindow(m);
    const paid = await call('POST', `/api/invoices/${inv._id}/payment`, { body: { method: 'bank_transfer', amount: 300, reference: 'MASTER1' } });
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
    assert.equal(paid.body.invoice.balance, 100);
    assert.equal(paid.body.invoice.status, 'partial');
    const refused = await roomTo(a, await guestWindowOf(a));
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.equal((await invoiceOfWindow(m)).total, 400);
  });
});

describe('removing a master folio', () => {
  test('sends every stay\'s charges back to its guest', async () => {
    const m = await master();
    const a = await book();
    const b = await book();
    const extra = await addCharge(b, 30, 'Spa');
    await roomTo(a, m);
    await roomTo(b, m);
    await chargeTo(extra, m);
    await invoiceOfWindow(m);
    const gone = await call('DELETE', `/api/folio-windows/${m._id}`);
    assert.equal(gone.status, 200, JSON.stringify(gone.body));
    assert.equal((await guestInvoice(a)).total, 200);
    assert.equal((await guestInvoice(b)).total, 230);
    assert.equal((await db.select().from(s.folioWindows).where(eq(s.folioWindows.id, m._id))).length, 0);
    assert.equal((await db.select().from(s.invoices).where(eq(s.invoices.windowId, m._id))).length, 0);
  });

  test('is refused once a payment has been taken on it', async () => {
    const m = await master();
    const r = await book();
    await roomTo(r, m);
    const inv = await invoiceOfWindow(m);
    await call('POST', `/api/invoices/${inv._id}/payment`, { body: { method: 'bank_transfer', amount: 50, reference: 'MASTER2' } });
    assert.equal((await call('DELETE', `/api/folio-windows/${m._id}`)).status, 409);
    assert.equal((await invoiceOfWindow(m)).total, 200);
  });
});

describe('sending a company its invoice', () => {
  test('the PDF is made without a stay', async () => {
    const m = await master();
    const r = await book();
    await roomTo(r, m);
    const inv = await invoiceOfWindow(m);
    const res = await fetch(`http://localhost:${PORT}/api/invoices/${inv._id}/pdf`, { headers: { Cookie: adminCookie } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    assert.ok((await res.arrayBuffer()).byteLength > 500);
  });

  test('it goes to the company\'s billing email, never to the guest', async () => {
    const noEmail = await master(company);
    const withEmail = await master(rival);
    const refused = await call('POST', `/api/invoices/${(await invoiceOfWindow(noEmail))._id}/send`);
    assert.equal(refused.status, 400);
    assert.match(refused.body.message, /billing email/i);
    // Email is not connected in tests, so reaching that complaint shows the company's address was the one tried.
    const tried = await call('POST', `/api/invoices/${(await invoiceOfWindow(withEmail))._id}/send`);
    assert.equal(tried.status, 500);
    assert.match(tried.body.message, /not connected/i);
  });

  test('the same goes for a company window on a single stay', async () => {
    const r = await book();
    const w = (await call('POST', '/api/folio-windows', { body: { reservationId: r._id, companyId: company.id } })).body.window;
    const refused = await call('POST', `/api/invoices/${(await invoiceOfWindow(w))._id}/send`);
    assert.equal(refused.status, 400);
    assert.match(refused.body.message, /billing email/i);
  });

  test('online payment links are not offered for a company\'s invoice', async () => {
    const m = await master();
    const r = await book();
    await roomTo(r, m);
    const inv = await invoiceOfWindow(m);
    const res = await call('POST', `/api/invoices/${inv._id}/payment-links`, { body: {} });
    assert.equal(res.status, 400);
    assert.match(res.body.message, /company/i);
  });
});
