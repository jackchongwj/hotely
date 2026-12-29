import { and, eq, inArray, notExists, sql } from 'drizzle-orm';
import { fileURLToPath } from 'node:url';
import { getDb, closeDb } from './client.js';
import { reservations, reservationNights, roomDetails } from './schema.js';
import { nightDates } from '../utils/stayNights.js';

/**
 * Gives every booking that has no stored nights one night per day at its room type's price today.
 * Safe to run again: a booking that already has nights is never touched. A booking with no room type has no price to use and is skipped.
 * `only` limits the run to those reservation ids.
 */
export const backfillNights = async (db = getDb(), { only } = {}) => {
  const hasNights = db.select({ one: sql`1` }).from(reservationNights).where(eq(reservationNights.reservationId, reservations.id));
  const rows = await db.select({
    id: reservations.id, arrivalDate: reservations.arrivalDate, departureDate: reservations.departureDate,
    roomTypeId: reservations.roomTypeId, price: roomDetails.price,
  }).from(reservations)
    .leftJoin(roomDetails, eq(reservations.roomTypeId, roomDetails.id))
    .where(and(notExists(hasNights), only ? inArray(reservations.id, only) : undefined));

  const result = { reservations: 0, nights: 0, skipped: 0 };
  const values = [];
  for (const r of rows) {
    if (!r.roomTypeId) { result.skipped += 1; continue; }
    const dates = nightDates(r.arrivalDate, r.departureDate);
    values.push(...dates.map((stayDate) => ({ reservationId: r.id, stayDate, rate: r.price ?? 0 })));
    result.reservations += 1;
    result.nights += dates.length;
  }
  for (let i = 0; i < values.length; i += 1000) {
    await db.insert(reservationNights).values(values.slice(i, i + 1000)).onConflictDoNothing();
  }
  return result;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  backfillNights().then(async (r) => {
    console.log(`Backfilled ${r.nights} nights for ${r.reservations} bookings${r.skipped ? ` (${r.skipped} skipped: no room type)` : ''}.`);
    await closeDb();
  }).catch((err) => { console.error(err); process.exit(1); });
}
