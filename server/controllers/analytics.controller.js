import { and, count, eq, gt, gte, lt, sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { reservations, rooms, roomDetails, hotelSettings } from '../db/schema.js';
import { inInventory } from '../utils/roomInventory.js';
import { stayRoomCharge, addDaysKey } from '../utils/stayNights.js';
import { getBusinessDate } from '../services/businessDate.service.js';
import { earnedByDay } from '../services/revenue.service.js';

const db = getDb();
// Server config, not user input — safe to inline as a raw literal. Must be
// raw rather than a bound parameter: Postgres's GROUP BY validity check
// requires syntactically identical expressions, and re-interpolating the
// same JS value with `sql` gives it a distinct placeholder ($1 vs $3 vs $4)
// each time, which Postgres can't prove are equal at parse time even though
// they'll bind to the same value — it rejects the query as ungrouped.
const TZ = sql.raw(`'${process.env.TZ ?? 'UTC'}'`);

// ─── helpers ─────────────────────────────────────────────────────────────────

const dayStart = (d) => { const x = new Date(d); x.setHours(0,0,0,0); return x; };
const addDays  = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

// By room type and by channel, a booking is worth its whole stay at the rates it was booked at (cancelled ones left out).
// The inner join to room types drops reservations that have none, as these breakdowns always have.
const revenueExpr = stayRoomCharge;

// ─── Occupancy trend (existing, kept) ────────────────────────────────────────

export const getOccupancyTrend = async (req, res) => {
  try {
    const days = req.query.period === '90d' ? 90 : 30;
    const [{ total: totalRooms }] = await db.select({ total: count() }).from(rooms).where(inInventory);
    const result = [];

    for (let i = days - 1; i >= 0; i--) {
      const date = dayStart(addDays(new Date(), -i));
      const next = addDays(date, 1);
      const [{ occupied }] = await db.select({ occupied: count() }).from(reservations).where(and(
        eq(reservations.cancelled, false), eq(reservations.checkedIn, true), eq(reservations.checkedOut, false),
        lt(reservations.arrivalDate, next), gt(reservations.departureDate, date),
      ));
      result.push({
        date: date.toISOString().slice(0, 10),
        occupied, total: totalRooms,
        rate: totalRooms > 0 ? Math.round((occupied / totalRooms) * 100) : 0,
      });
    }
    res.json({ trend: result });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ─── Revenue by room type (existing, kept) ───────────────────────────────────

export const getRevenueByType = async (req, res) => {
  try {
    const rows = await db.select({
      name: sql`COALESCE(${roomDetails.name}, 'Unknown')`.as('name'),
      revenue: sql`SUM(${revenueExpr})`.mapWith(Number),
      count: count(),
    }).from(reservations)
      .innerJoin(roomDetails, eq(reservations.roomTypeId, roomDetails.id))
      .where(eq(reservations.cancelled, false))
      .groupBy(roomDetails.name)
      .orderBy(sql`SUM(${revenueExpr}) DESC`);
    res.json({ breakdown: rows });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ─── KPIs ─────────────────────────────────────────────────────────────────────

export const getKPIs = async (req, res) => {
  try {
    const days = req.query.period === '90d' ? 90 : req.query.period === 'all' ? null : 30;
    const [{ total: totalRooms }] = await db.select({ total: count() }).from(rooms).where(inInventory);
    const [settings] = await db.select().from(hotelSettings).limit(1);

    const matchConditions = [eq(reservations.cancelled, false)];
    if (days) matchConditions.push(gte(reservations.arrivalDate, addDays(new Date(), -days)));

    const today = await getBusinessDate();
    const [earned, [stays], [{ occupied: currentOcc }]] = await Promise.all([
      earnedByDay(days ? addDaysKey(today, -(days - 1)) : null, today),
      db.select({
        totalBookings: count(),
        stayNights: sql`COALESCE(SUM(${reservations.daysOfStay}), 0)`.mapWith(Number),
      }).from(reservations).where(and(...matchConditions)),
      db.select({ occupied: count() }).from(reservations).where(and(
        eq(reservations.cancelled, false), eq(reservations.checkedIn, true), eq(reservations.checkedOut, false),
      )),
    ]);

    const totalRevenue = Math.round(earned.reduce((sum, r) => sum + r.revenue, 0) * 100) / 100;
    const totalNights = earned.reduce((sum, r) => sum + r.nights, 0);
    const totalBookings = stays?.totalBookings ?? 0;
    const periodDays = days ?? 365;
    const availableRoomNights = totalRooms * periodDays;
    const revPAR = availableRoomNights > 0 ? totalRevenue / availableRoomNights : 0;
    const adr = totalNights > 0 ? totalRevenue / totalNights : 0;
    const avgStay = totalBookings > 0 ? (stays?.stayNights ?? 0) / totalBookings : 0;
    const occupancyRate = totalRooms > 0 ? Math.round((currentOcc / totalRooms) * 100) : 0;

    res.json({
      totalRevenue,
      totalBookings,
      totalNights,
      revPAR: Math.round(revPAR * 100) / 100,
      adr: Math.round(adr * 100) / 100,
      avgStay: Math.round(avgStay * 10) / 10,
      occupancyRate,
      occupiedRooms: currentOcc,
      totalRooms,
      currencySymbol: settings?.currencySymbol ?? '$',
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ─── Daily revenue trend ──────────────────────────────────────────────────────

export const getRevenueTrend = async (req, res) => {
  try {
    const days = req.query.period === '90d' ? 90 : 30;
    const today = await getBusinessDate();
    const fromKey = addDaysKey(today, -(days - 1));

    const dateKey = sql`to_char(${reservations.arrivalDate} AT TIME ZONE ${TZ}, 'YYYY-MM-DD')`;
    const [earned, arrivals] = await Promise.all([
      earnedByDay(fromKey, today),
      db.select({ date: dateKey.as('date'), bookings: count() }).from(reservations)
        .where(and(eq(reservations.cancelled, false), gte(reservations.arrivalDate, new Date(`${fromKey}T00:00:00Z`))))
        .groupBy(dateKey),
    ]);

    const revenueOf = Object.fromEntries(earned.map((r) => [r.date, r.revenue]));
    const bookingsOf = Object.fromEntries(arrivals.map((r) => [r.date, r.bookings]));
    const trend = Array.from({ length: days }, (_, i) => {
      const date = addDaysKey(fromKey, i);
      return { date, revenue: revenueOf[date] ?? 0, bookings: bookingsOf[date] ?? 0 };
    });
    res.json({ trend });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ─── Booking channel breakdown ────────────────────────────────────────────────

export const getBookingChannels = async (req, res) => {
  try {
    const rows = await db.select({
      channel: sql`COALESCE(${reservations.bookingChannel}, 'Unknown')`.as('channel'),
      count: count(),
      revenue: sql`SUM(${revenueExpr})`.mapWith(Number),
    }).from(reservations)
      .innerJoin(roomDetails, eq(reservations.roomTypeId, roomDetails.id))
      .where(eq(reservations.cancelled, false))
      .groupBy(reservations.bookingChannel)
      .orderBy(sql`count(*) DESC`);
    res.json({ channels: rows });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ─── Monthly summary (last 12 months) ────────────────────────────────────────

export const getMonthlySummary = async (req, res) => {
  try {
    // The last 12 months at the hotel, this month last.
    const businessDate = await getBusinessDate();
    const [year, month] = businessDate.split('-').map(Number);
    const months = Array.from({ length: 12 }, (_, i) => {
      const index = year * 12 + (month - 1) - 11 + i;
      return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
    });
    const from = new Date(`${months[0]}-01T00:00:00Z`);

    const monthKey = sql`to_char(${reservations.arrivalDate} AT TIME ZONE ${TZ}, 'YYYY-MM')`;
    const [earned, arrivals] = await Promise.all([
      earnedByDay(`${months[0]}-01`, businessDate),
      db.select({ month: monthKey.as('month'), bookings: count() }).from(reservations)
        .where(and(eq(reservations.cancelled, false), gte(reservations.arrivalDate, from)))
        .groupBy(monthKey),
    ]);

    const byMonth = {};
    for (const r of earned) {
      const m = (byMonth[r.date.slice(0, 7)] ??= { revenue: 0, nights: 0 });
      m.revenue = Math.round((m.revenue + r.revenue) * 100) / 100;
      m.nights += r.nights;
    }
    const bookingsOf = Object.fromEntries(arrivals.map((r) => [r.month, r.bookings]));

    const summary = months.map((key) => ({ month: key, revenue: byMonth[key]?.revenue ?? 0, bookings: bookingsOf[key] ?? 0, nights: byMonth[key]?.nights ?? 0 }));
    res.json({ summary });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};
