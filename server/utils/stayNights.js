import { and, eq, inArray, sql } from 'drizzle-orm';
import { reservations, reservationNights } from '../db/schema.js';

const DAY = 86_400_000;

/** Today's calendar date at the hotel, as YYYY-MM-DD. */
export const hotelToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: process.env.HOTEL_TIMEZONE || 'Asia/Kuala_Lumpur' }).format(new Date());

/** A calendar date moved by a number of days. */
export const addDaysKey = (key, days) => dateKey(Date.parse(`${key}T00:00:00Z`) + days * DAY);

/** The calendar date (UTC) a stored date falls on. Booking dates are stored at UTC midnight, so this is the date the guest chose. */
export const dateKey = (value) => new Date(value).toISOString().slice(0, 10);

/** Each night a stay sleeps, as calendar dates: the arrival day up to the day before departure. A stay is at least one night. */
export const nightDates = (arrival, departure) => {
  const start = Date.parse(`${dateKey(arrival)}T00:00:00Z`);
  const end = Date.parse(`${dateKey(departure)}T00:00:00Z`);
  const count = Math.max(1, Math.round((end - start) / DAY));
  return Array.from({ length: count }, (_, i) => dateKey(start + i * DAY));
};

/**
 * What has to change so the stored nights match the wanted dates. Nights that stay keep the rate they were booked at;
 * only new nights take the current rate. `repriceAll` replaces every night, for a change of room type.
 */
export const planNightSync = (existing, wanted, rate, { repriceAll = false } = {}) => {
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0) throw new Error('A night needs a rate that is zero or more.');
  const kept = repriceAll ? new Set() : new Set(existing.map((n) => n.stayDate));
  const wantedSet = new Set(wanted);
  return {
    insert: wanted.filter((d) => !kept.has(d)).map((stayDate) => ({ stayDate, rate })),
    remove: existing.map((n) => n.stayDate).filter((d) => repriceAll || !wantedSet.has(d)),
  };
};

const cents = (n) => Math.round(n * 100) / 100;

/** The stay as invoice lines: one per run of nights at the same rate, in date order. */
export const rateGroups = (nights) => {
  const groups = [];
  for (const night of [...nights].sort((a, b) => a.stayDate.localeCompare(b.stayDate))) {
    const last = groups[groups.length - 1];
    if (last && last.rate === night.rate) last.nights += 1;
    else groups.push({ rate: night.rate, nights: 1 });
  }
  return groups.map((g) => ({ ...g, total: cents(g.rate * g.nights) }));
};

/** SQL for what a reservation's room costs: the sum of its stored nights. Use it in a query that selects from `reservations`. */
export const stayRoomCharge = sql`(select round(coalesce(sum(n.rate), 0)::numeric, 2)::float8 from reservation_nights n where n.reservation_id = ${reservations.id})`.mapWith(Number);

/**
 * Brings a reservation's stored nights in line with its dates and room type. Call it inside the transaction that changes the reservation.
 * `rate` is one price for every new night, or a Map of date to `{ rate, ratePlanId }` when a rate plan priced each night.
 */
export const syncNights = async (tx, reservation, rate, options) => {
  const existing = await tx.select({ stayDate: reservationNights.stayDate, rate: reservationNights.rate })
    .from(reservationNights).where(eq(reservationNights.reservationId, reservation.id));
  const perNight = rate instanceof Map ? rate : null;
  const plan = planNightSync(existing, nightDates(reservation.arrivalDate, reservation.departureDate), perNight ? 0 : rate, options);
  if (perNight) {
    plan.insert = plan.insert.map((n) => {
      const priced = perNight.get(n.stayDate);
      if (!priced) throw new Error(`No price was worked out for ${n.stayDate}.`);
      return { stayDate: n.stayDate, rate: priced.rate, ratePlanId: priced.ratePlanId ?? null };
    });
  }
  if (plan.remove.length) {
    await tx.delete(reservationNights).where(and(eq(reservationNights.reservationId, reservation.id), inArray(reservationNights.stayDate, plan.remove)));
  }
  if (plan.insert.length) {
    await tx.insert(reservationNights).values(plan.insert.map((n) => ({ ...n, reservationId: reservation.id })));
  }
  return plan;
};
