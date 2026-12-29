import { eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { reservationNights } from '../db/schema.js';
import { backfillNights } from '../db/backfillNights.js';

const db = getDb();

/** A reservation's nights, oldest first. A booking made before nights were stored is priced at today's room rate the first time it is asked for. */
export const nightsFor = async (reservationId) => {
  const read = () => db.select({ stayDate: reservationNights.stayDate, rate: reservationNights.rate })
    .from(reservationNights).where(eq(reservationNights.reservationId, reservationId));
  let rows = await read();
  if (rows.length === 0) {
    await backfillNights(db, { only: [reservationId] });
    rows = await read();
  }
  return rows.sort((a, b) => a.stayDate.localeCompare(b.stayDate));
};

export const roomChargeFor = async (reservationId) =>
  Math.round((await nightsFor(reservationId)).reduce((sum, n) => sum + n.rate, 0) * 100) / 100;
