import { and, count, eq, gte, lte, sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { reservations, reservationNights } from '../db/schema.js';
import { getBusinessDate } from './businessDate.service.js';

const db = getDb();

/**
 * Room revenue earned per day, from dates `from` to `to` (YYYY-MM-DD, inclusive, `to` defaults to the business date).
 * A night is earned once the guest has checked in and the night has come (it is not later than the business date); cancelled stays earn nothing.
 * Each night counts at the rate it was booked at.
 */
export const earnedByDay = async (from, to) => {
  const businessDate = await getBusinessDate();
  const upTo = !to || to > businessDate ? businessDate : to;
  const conditions = [eq(reservations.cancelled, false), eq(reservations.checkedIn, true), lte(reservationNights.stayDate, upTo)];
  if (from) conditions.push(gte(reservationNights.stayDate, from));
  return db.select({
    date: reservationNights.stayDate,
    revenue: sql`round(sum(${reservationNights.rate})::numeric, 2)::float8`.mapWith(Number),
    nights: count(),
  }).from(reservationNights)
    .innerJoin(reservations, eq(reservationNights.reservationId, reservations.id))
    .where(and(...conditions))
    .groupBy(reservationNights.stayDate)
    .orderBy(reservationNights.stayDate);
};
