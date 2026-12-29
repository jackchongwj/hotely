// Fills in nightly rates for bookings made before nights were stored. Creates its own guest, room type and bookings.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { eq, inArray, like } from 'drizzle-orm';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');
const { backfillNights } = await import('../db/backfillNights.js');

const surname = 'Backfill';
let db, guest, type;

const nightsOf = async (id) =>
  (await db.select().from(s.reservationNights).where(eq(s.reservationNights.reservationId, id))).sort((a, b) => a.stayDate.localeCompare(b.stayDate)).map((n) => [n.stayDate, n.rate]);
const reserve = async (code, arrival, departure, extra = {}) => (await db.insert(s.reservations).values({
  reservationId: code, customerId: guest.id, numAdults: 1, numChildren: 0, roomTypeId: type.id, bookingChannel: 'Phone',
  arrivalDate: new Date(`${arrival}T00:00:00Z`), departureDate: new Date(`${departure}T00:00:00Z`),
  daysOfStay: Math.round((Date.parse(departure) - Date.parse(arrival)) / 86400000), ...extra,
}).returning())[0];

const mine = async () => (await db.select({ id: s.reservations.id }).from(s.reservations).where(like(s.reservations.reservationId, 'BF-%'))).map((r) => r.id);
const run = async () => backfillNights(db, { only: await mine() });

const removeFixtures = async () => {
  const types = await db.select().from(s.roomDetails).where(like(s.roomDetails.name, `${surname}%`));
  if (types.length) {
    const ids = types.map((t) => t.id);
    await db.delete(s.reservations).where(inArray(s.reservations.roomTypeId, ids));
    await db.delete(s.roomDetails).where(inArray(s.roomDetails.id, ids));
  }
  await db.delete(s.reservations).where(like(s.reservations.reservationId, 'BF-%'));
  await db.delete(s.guests).where(eq(s.guests.lastName, surname));
};

before(async () => {
  db = getDb();
  await removeFixtures();
  [guest] = await db.insert(s.guests).values({
    customerId: 'CBFILL', firstName: 'Back', lastName: surname, phone: '0100000008', email: 'backfill@example.com',
    identification: 'BF-1', dateOfBirth: new Date('1990-01-01'), nationality: 'Malaysia', address: 'Test',
  }).returning();
  [type] = await db.insert(s.roomDetails).values({ name: `${surname} Room`, description: 'Test', price: 120 }).returning();
});

after(async () => { await removeFixtures(); await closeDb(); });

describe('backfillNights', () => {
  test('gives an old booking one night per day at the current room price, cancelled ones included', async () => {
    const live = await reserve('BF-1', '2031-03-01', '2031-03-04');
    const gone = await reserve('BF-2', '2031-03-10', '2031-03-11', { cancelled: true });
    await run();
    assert.deepEqual(await nightsOf(live.id), [['2031-03-01', 120], ['2031-03-02', 120], ['2031-03-03', 120]]);
    assert.deepEqual(await nightsOf(gone.id), [['2031-03-10', 120]]);
  });

  test('can be run again without changing anything, even after the price moves', async () => {
    await db.update(s.roomDetails).set({ price: 999 }).where(eq(s.roomDetails.id, type.id));
    const before = await db.select().from(s.reservationNights).where(inArray(s.reservationNights.reservationId, await mine()));
    const result = await run();
    assert.equal(result.reservations, 0);
    assert.equal((await db.select().from(s.reservationNights).where(inArray(s.reservationNights.reservationId, await mine()))).length, before.length);
    assert.deepEqual(await nightsOf((await db.select().from(s.reservations).where(eq(s.reservations.reservationId, 'BF-1')))[0].id), [['2031-03-01', 120], ['2031-03-02', 120], ['2031-03-03', 120]]);
  });

  test('leaves a booking that already has nights exactly as it is', async () => {
    const r = await reserve('BF-3', '2031-04-01', '2031-04-03');
    await db.insert(s.reservationNights).values({ reservationId: r.id, stayDate: '2031-04-01', rate: 55 });
    await run();
    assert.deepEqual(await nightsOf(r.id), [['2031-04-01', 55]]);
  });

  test('skips a booking with no room type instead of inventing a price, and says how many', async () => {
    const r = await reserve('BF-4', '2031-05-01', '2031-05-02', { roomTypeId: null });
    const result = await run();
    assert.deepEqual(await nightsOf(r.id), []);
    assert.equal(result.skipped, 1);
  });

  test('reports how many bookings and nights it wrote', async () => {
    await reserve('BF-5', '2031-06-01', '2031-06-03');
    const result = await run();
    assert.deepEqual([result.reservations, result.nights], [1, 2]);
  });
});
