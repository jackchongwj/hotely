// SST on the room charge and tourism tax for foreign guests, as their own lines on the invoice.
// Creates its own guests, room type and reservations; pins the tax settings it needs and restores them.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { eq, inArray, like } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');

const PORT = 5115;
const startedAt = new Date();
const surname = 'Taxtest';
let server, db, cookie, roomType, original;
const guests = {};

const call = async (method, path, body) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const setTaxes = (values) => db.update(s.hotelSettings).set(values);

const removeFixtures = async () => {
  const types = await db.select().from(s.roomDetails).where(like(s.roomDetails.name, `${surname}%`));
  const people = await db.select().from(s.guests).where(eq(s.guests.lastName, surname));
  if (people.length) {
    const booked = await db.select().from(s.reservations).where(inArray(s.reservations.customerId, people.map((g) => g.id)));
    if (booked.length) {
      const ids = booked.map((r) => r.id);
      const invs = await db.select().from(s.invoices).where(inArray(s.invoices.reservationId, ids));
      if (invs.length) {
        const invIds = invs.map((i) => i.id);
        await db.delete(s.invoicePayments).where(inArray(s.invoicePayments.invoiceId, invIds));
        await db.delete(s.invoiceLineItems).where(inArray(s.invoiceLineItems.invoiceId, invIds));
        await db.delete(s.invoices).where(inArray(s.invoices.id, invIds));
      }
      await db.delete(s.folios).where(inArray(s.folios.reservationId, ids));
      await db.delete(s.reservations).where(inArray(s.reservations.id, ids));
    }
    await db.delete(s.guests).where(inArray(s.guests.id, people.map((g) => g.id)));
  }
  if (types.length) await db.delete(s.roomDetails).where(inArray(s.roomDetails.id, types.map((t) => t.id)));
};

const makeGuest = async (code, nationality) => (await db.insert(s.guests).values({
  customerId: code, firstName: 'Tax', lastName: surname, phone: '0100000005', email: `${code.toLowerCase()}@example.com`,
  identification: code, dateOfBirth: new Date('1990-01-01'), nationality, address: 'Test',
}).returning())[0];

let seq = 0;
const reserve = async (guest, nights = 2) => {
  const day = 10 + (seq++ % 15);
  const res = await call('POST', '/api/reservation-list', {
    customerId: guest.customerId, roomType: roomType.id, arrivalDate: `2033-06-${String(day).padStart(2, '0')}`,
    departureDate: `2033-06-${String(day + nights).padStart(2, '0')}`, numAdults: 1, numChildren: 0, daysOfStay: nights, bookingChannel: 'Walk-in',
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.reservation;
};
const invoiceFor = async (reservation) => (await call('GET', `/api/invoices/reservation/${reservation._id ?? reservation.id}`)).body.invoice;

before(async () => {
  db = getDb();
  await removeFixtures();
  const [admin] = await db.select().from(s.users).where(eq(s.users.role, 'Administrator'));
  cookie = `accessToken=${jwt.sign({ id: admin.id, email: admin.email, role: admin.role }, process.env.JWT_SECRET, { expiresIn: '10m' })}`;
  const [row] = await db.select().from(s.hotelSettings).limit(1);
  original = { taxRate: row.taxRate ?? 0, sstRate: row.sstRate ?? 0, tourismTaxPerNight: row.tourismTaxPerNight ?? 0 };
  await setTaxes({ taxRate: 0, sstRate: 8, tourismTaxPerNight: 10 });
  [roomType] = await db.insert(s.roomDetails).values({ name: `${surname} Room`, description: 'Test', price: 100 }).returning();
  for (let i = 0; i < 20; i++) await db.insert(s.rooms).values({ roomNumber: 99800 + i, roomTypeId: roomType.id, roomStatus: 'Vacant' });
  guests.foreign = await makeGuest('CTAXF', 'Singapore');
  guests.local = await makeGuest('CTAXM', 'Malaysia');
  guests.localAlt = await makeGuest('CTAXA', ' malaysian ');
  server = await startServer(PORT);
});

after(async () => {
  if (server) await stopServer(server);
  await new Promise((resolve) => setTimeout(resolve, 500));
  await db.delete(s.rooms).where(inArray(s.rooms.roomTypeId, [roomType.id]));
  await removeFixtures();
  await setTaxes(original);
  await forgetAnonymousLogs(db, startedAt);
  await closeDb();
});

describe('invoice taxes', () => {
  test('a foreign guest pays SST on the room and tourism tax per night, each on its own line', async () => {
    const inv = await invoiceFor(await reserve(guests.foreign, 2));
    assert.equal(inv.subtotal, 200);
    assert.equal(inv.sstRate, 8);
    assert.equal(inv.sstAmount, 16);
    assert.equal(inv.tourismTaxRate, 10);
    assert.equal(inv.tourismTaxAmount, 20);
    assert.equal(inv.total, 236);
    assert.equal(inv.balance, 236);
  });

  test('a Malaysian guest pays SST but no tourism tax, however the nationality is written', async () => {
    for (const guest of [guests.local, guests.localAlt]) {
      const inv = await invoiceFor(await reserve(guest, 2));
      assert.equal(inv.sstAmount, 16);
      assert.equal(inv.tourismTaxAmount, 0);
      assert.equal(inv.tourismTaxRate, 0);
      assert.equal(inv.total, 216);
    }
  });

  test('SST is charged on the room only, not on extras added to the bill', async () => {
    const stay = await reserve(guests.local, 2);
    const added = await call('POST', '/api/folio', { reservationId: stay._id ?? stay.id, description: 'Laundry', amount: 30, category: 'Laundry' });
    assert.equal(added.status, 201);
    const inv = await invoiceFor(stay);
    assert.equal(inv.subtotal, 230);
    assert.equal(inv.sstAmount, 16);
    assert.equal(inv.total, 246);
  });

  test('the other tax rate still applies to the whole subtotal, on top of both', async () => {
    await setTaxes({ taxRate: 10 });
    const inv = await invoiceFor(await reserve(guests.foreign, 1));
    assert.equal(inv.subtotal, 100);
    assert.equal(inv.taxAmount, 10);
    assert.equal(inv.sstAmount, 8);
    assert.equal(inv.tourismTaxAmount, 10);
    assert.equal(inv.total, 128);
    await setTaxes({ taxRate: 0 });
  });

  test('nothing is charged while the rates are 0', async () => {
    await setTaxes({ sstRate: 0, tourismTaxPerNight: 0 });
    const inv = await invoiceFor(await reserve(guests.foreign, 2));
    assert.equal(inv.sstAmount, 0);
    assert.equal(inv.tourismTaxAmount, 0);
    assert.equal(inv.total, 200);
    await setTaxes({ sstRate: 8, tourismTaxPerNight: 10 });
  });

  test('an invoice keeps the taxes it was made with when the rates change later', async () => {
    const stay = await reserve(guests.foreign, 1);
    const first = await invoiceFor(stay);
    await setTaxes({ sstRate: 6, tourismTaxPerNight: 15 });
    const again = await invoiceFor(stay);
    assert.equal(again.sstAmount, first.sstAmount);
    assert.equal(again.total, first.total);
    await setTaxes({ sstRate: 8, tourismTaxPerNight: 10 });
  });

  test('the PDF still renders with the new taxes', async () => {
    const stay = await reserve(guests.foreign, 2);
    const inv = await invoiceFor(stay);
    const res = await fetch(`http://localhost:${PORT}/api/invoices/${inv._id ?? inv.id}/pdf`, { headers: { Cookie: cookie } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    assert.ok((await res.arrayBuffer()).byteLength > 1000);
  });
});
