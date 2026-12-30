import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { auditRuns, guests, hotelSettings, invoices, invoicePayments, reservations, rooms, users } from '../db/schema.js';
import { inInventory } from '../utils/roomInventory.js';
import { addDaysKey } from '../utils/stayNights.js';
import { auditDue, dueDates, hotelNow, parseAuditTime } from '../utils/businessDay.js';
import { getBusinessDate, setBusinessDate, dayRange } from './businessDate.service.js';
import { earnedByDay } from './revenue.service.js';
import { refreshInvoice } from '../controllers/invoice.controller.js';

const db = getDb();

// One number for the advisory lock so two audits (a click and the 03:00 job) never close the same date together.
const AUDIT_LOCK = 7_300_001;
const zone = () => process.env.HOTEL_TIMEZONE || 'Asia/Kuala_Lumpur';
const round2 = (n) => Math.round(n * 100) / 100;

export class AuditError extends Error {
  constructor(status, message) { super(message); this.name = 'AuditError'; this.status = status; }
}

export const auditCutoff = () => parseAuditTime(process.env.NIGHT_AUDIT_TIME || '03:00');

const guestName = sql`${guests.firstName} || ' ' || ${guests.lastName}`;
const sameDay = (column, range) => and(gte(column, range.start), lt(column, range.end));
const stayRow = { id: reservations.id, reservationId: reservations.reservationId, guest: guestName.as('guest') };

/** What the front desk should look at before the day is closed. */
export const closingChecks = async (date) => {
  const range = dayRange(date);
  const live = and(eq(reservations.cancelled, false), eq(reservations.checkedOut, false));
  const [arrivalsNotCheckedIn, departuresNotCheckedOut, occupiedWithoutStay] = await Promise.all([
    db.select(stayRow).from(reservations).leftJoin(guests, eq(reservations.customerId, guests.id))
      .where(and(live, eq(reservations.checkedIn, false), sameDay(reservations.arrivalDate, range)))
      .orderBy(asc(reservations.reservationId)),
    db.select(stayRow).from(reservations).leftJoin(guests, eq(reservations.customerId, guests.id))
      .where(and(live, eq(reservations.checkedIn, true), lt(reservations.departureDate, range.end)))
      .orderBy(asc(reservations.reservationId)),
    db.select({ id: rooms.id, roomNumber: rooms.roomNumber }).from(rooms)
      .where(and(inInventory, eq(rooms.roomStatus, 'Occupied'), sql`not exists (
        select 1 from ${reservations} r where r.room_id = ${rooms.id} and r.checked_in and not r.checked_out and not r.cancelled)`))
      .orderBy(asc(rooms.roomNumber)),
  ]);
  return { arrivalsNotCheckedIn, departuresNotCheckedOut, occupiedWithoutStay };
};

/** The day's figures. Room revenue counts each night once the guest has checked in, at the rate it was sold at. */
export const dayFigures = async (date) => {
  const range = dayRange(date);
  const [[{ total: roomsAvailable }], earned, [{ arrivals }], [{ departures }], payRows] = await Promise.all([
    db.select({ total: sql`count(*)`.mapWith(Number) }).from(rooms).where(inInventory),
    earnedByDay(date, date),
    db.select({ arrivals: sql`count(*)`.mapWith(Number) }).from(reservations)
      .where(and(eq(reservations.cancelled, false), eq(reservations.checkedIn, true), sameDay(reservations.arrivalDate, range))),
    db.select({ departures: sql`count(*)`.mapWith(Number) }).from(reservations)
      .where(and(eq(reservations.checkedOut, true), sameDay(reservations.departureDate, range))),
    db.select({
      method: invoicePayments.method,
      net: sql`round(sum(case when ${invoicePayments.kind} = 'refund' then -${invoicePayments.amount} else ${invoicePayments.amount} end)::numeric, 2)::float8`.mapWith(Number),
    }).from(invoicePayments)
      .where(and(eq(invoicePayments.status, 'succeeded'), sql`(${invoicePayments.paidAt} at time zone ${zone()})::date = ${date}::date`))
      .groupBy(invoicePayments.method),
  ]);
  const roomRevenue = earned[0]?.revenue ?? 0;
  const nightsSold = earned[0]?.nights ?? 0;
  return {
    roomsAvailable, nightsSold, roomRevenue,
    occupancy: roomsAvailable ? round2((nightsSold / roomsAvailable) * 100) : 0,
    adr: nightsSold ? round2(roomRevenue / nightsSold) : 0,
    revpar: roomsAvailable ? round2(roomRevenue / roomsAvailable) : 0,
    arrivals, departures, noShows: 0,
    payments: Object.fromEntries(payRows.map((r) => [r.method, r.net])),
  };
};

const lastRun = async () => {
  const [row] = await db.select({ businessDate: auditRuns.businessDate, runAt: auditRuns.runAt, mode: auditRuns.mode }).from(auditRuns).orderBy(desc(auditRuns.businessDate)).limit(1);
  return row ?? null;
};

export const previewAudit = async () => {
  const businessDate = await getBusinessDate();
  const [checks, figures, last] = await Promise.all([closingChecks(businessDate), dayFigures(businessDate), lastRun()]);
  return { businessDate, canRun: businessDate < hotelNow().date, checks, figures, lastRun: last };
};

export const auditHistory = async (limit = 60) => (await db.select({
  id: auditRuns.id, businessDate: auditRuns.businessDate, mode: auditRuns.mode, runAt: auditRuns.runAt, summary: auditRuns.summary,
  runBy: { fname: users.fname, lname: users.lname },
}).from(auditRuns).leftJoin(users, eq(auditRuns.runById, users.id)).orderBy(desc(auditRuns.businessDate)).limit(limit));

/**
 * Closes the current business date: marks the chosen no-shows (a manual run only), keeps the day's figures and moves the date on.
 * `manual` may close any date that has ended; `auto` waits for the cut-off hour. A date is closed at most once and never skipped.
 * Open invoices of guests in the house are brought up to date afterwards. That step can be repeated, so a failure there does not undo the close.
 */
export const runAudit = async ({ mode = 'manual', runById = null, noShowIds = [], now = hotelNow(), cutoff = auditCutoff() } = {}) => {
  const closed = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${AUDIT_LOCK})`);
    const date = await getBusinessDate(tx);
    if (mode === 'manual' ? date >= now.date : !auditDue(date, now, cutoff)) {
      throw new AuditError(409, `The business date ${date} has not ended yet, so there is nothing to close.`);
    }
    const [already] = await tx.select({ id: auditRuns.id }).from(auditRuns).where(eq(auditRuns.businessDate, date));
    if (already) throw new AuditError(409, `The night audit for ${date} has already been run.`);

    let noShows = 0;
    if (mode === 'manual' && noShowIds.length) {
      const range = dayRange(date);
      const rows = await tx.select({ id: reservations.id }).from(reservations)
        .where(and(inArray(reservations.id, noShowIds), eq(reservations.checkedIn, false), eq(reservations.checkedOut, false), eq(reservations.cancelled, false), sameDay(reservations.arrivalDate, range)));
      if (rows.length !== new Set(noShowIds).size) throw new AuditError(400, 'Only confirmed arrivals due on the business date can be marked as no-shows.');
      await tx.update(reservations).set({ noShow: true, cancelled: true }).where(inArray(reservations.id, noShowIds));
      noShows = rows.length;
    }

    const [checks, figures] = await Promise.all([closingChecks(date), dayFigures(date)]);
    const summary = {
      figures: { ...figures, noShows },
      unresolved: { arrivals: checks.arrivalsNotCheckedIn.length - noShows, departures: checks.departuresNotCheckedOut.length, rooms: checks.occupiedWithoutStay.length },
      invoicesRefreshed: 0,
    };
    const [run] = await tx.insert(auditRuns).values({ businessDate: date, mode, runById, summary }).returning();
    await setBusinessDate(addDaysKey(date, 1), tx);
    return run;
  });

  let refreshed = 0;
  try {
    const open = await db.select({ id: invoices.id }).from(invoices)
      .innerJoin(reservations, eq(invoices.reservationId, reservations.id))
      .where(and(eq(reservations.checkedIn, true), eq(reservations.checkedOut, false), eq(reservations.cancelled, false), ne(invoices.status, 'void')));
    // A master folio belongs to no one stay, so the join above misses it; it is refreshed with the in-house stays.
    const masters = await db.select({ id: invoices.id }).from(invoices).where(and(isNull(invoices.reservationId), ne(invoices.status, 'void')));
    for (const { id } of [...open, ...masters]) if (await refreshInvoice(id)) refreshed += 1;
    if (refreshed) {
      closed.summary = { ...closed.summary, invoicesRefreshed: refreshed };
      await db.update(auditRuns).set({ summary: closed.summary }).where(eq(auditRuns.id, closed.id));
    }
  } catch (err) {
    console.error('[night audit] Invoice refresh failed after closing', closed.businessDate, err);
  }
  return closed;
};

/** Closes every date that is due, oldest first (the 03:00 job, and the catch-up after a server that was off). Returns the dates closed. */
export const runDueAudits = async ({ now = hotelNow(), cutoff = auditCutoff() } = {}) => {
  const closed = [];
  const due = dueDates(await getBusinessDate(), now, cutoff);
  for (let i = 0; i < due.length; i += 1) {
    try {
      closed.push((await runAudit({ mode: 'auto', now, cutoff })).businessDate);
    } catch (err) {
      if (err instanceof AuditError) break;
      throw err;
    }
  }
  return closed;
};
