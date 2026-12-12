import { and, count, eq, gt, gte, lt, sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { reservations, rooms, roomDetails, hotelSettings } from '../db/schema.js';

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

// Mirrors the original Mongo pipeline's $lookup + $unwind. NOTE: the original
// used the typo'd option `preserveNullAndEmpty` (the real Mongoose/Mongo
// option is `preserveNullAndEmptyArrays`), so $unwind silently fell back to
// its default — dropping reservations with no matching room type. That means
// it has always behaved as an INNER JOIN, not a LEFT JOIN. Ported faithfully:
// switching this to a left join would change every revenue figure below.
const revenueExpr = sql`(${reservations.daysOfStay} * COALESCE(${roomDetails.price}, 0))`;

// ─── Occupancy trend (existing, kept) ────────────────────────────────────────

export const getOccupancyTrend = async (req, res) => {
  try {
    const days = req.query.period === '90d' ? 90 : 30;
    const [{ total: totalRooms }] = await db.select({ total: count() }).from(rooms);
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
    const [{ total: totalRooms }] = await db.select({ total: count() }).from(rooms);
    const [settings] = await db.select().from(hotelSettings).limit(1);

    const matchConditions = [eq(reservations.cancelled, false)];
    if (days) matchConditions.push(gte(reservations.arrivalDate, addDays(new Date(), -days)));

    const [[agg], [{ occupied: currentOcc }]] = await Promise.all([
      db.select({
        totalRevenue: sql`COALESCE(SUM(${revenueExpr}), 0)`.mapWith(Number),
        totalBookings: count(),
        totalNights: sql`COALESCE(SUM(${reservations.daysOfStay}), 0)`.mapWith(Number),
      }).from(reservations)
        .innerJoin(roomDetails, eq(reservations.roomTypeId, roomDetails.id))
        .where(and(...matchConditions)),
      db.select({ occupied: count() }).from(reservations).where(and(
        eq(reservations.cancelled, false), eq(reservations.checkedIn, true), eq(reservations.checkedOut, false),
      )),
    ]);

    const data = agg ?? { totalRevenue: 0, totalBookings: 0, totalNights: 0 };
    const periodDays = days ?? 365;
    const availableRoomNights = totalRooms * periodDays;
    const revPAR = availableRoomNights > 0 ? data.totalRevenue / availableRoomNights : 0;
    const adr = data.totalNights > 0 ? data.totalRevenue / data.totalNights : 0;
    const avgStay = data.totalBookings > 0 ? data.totalNights / data.totalBookings : 0;
    const occupancyRate = totalRooms > 0 ? Math.round((currentOcc / totalRooms) * 100) : 0;

    res.json({
      totalRevenue: data.totalRevenue,
      totalBookings: data.totalBookings,
      totalNights: data.totalNights,
      revPAR: Math.round(revPAR * 100) / 100,
      adr: Math.round(adr * 100) / 100,
      avgStay: Math.round(avgStay * 10) / 10,
      occupancyRate,
      occupiedRooms: currentOcc,
      totalRooms,
      currencySymbol: settings?.currencySymbol ?? 'RM',
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ─── Daily revenue trend ──────────────────────────────────────────────────────

export const getRevenueTrend = async (req, res) => {
  try {
    const days = req.query.period === '90d' ? 90 : 30;
    const from = dayStart(addDays(new Date(), -(days - 1)));

    const dateKey = sql`to_char(${reservations.arrivalDate} AT TIME ZONE ${TZ}, 'YYYY-MM-DD')`;
    const rows = await db.select({
      date: dateKey.as('date'),
      revenue: sql`SUM(${revenueExpr})`.mapWith(Number),
      bookings: count(),
    }).from(reservations)
      .innerJoin(roomDetails, eq(reservations.roomTypeId, roomDetails.id))
      .where(and(eq(reservations.cancelled, false), gte(reservations.arrivalDate, from)))
      .groupBy(dateKey)
      .orderBy(dateKey);

    // Fill in missing days with 0
    const map = Object.fromEntries(rows.map(r => [r.date, r]));
    const trend = [];
    for (let i = 0; i < days; i++) {
      const date = dayStart(addDays(from, i)).toISOString().slice(0, 10);
      trend.push(map[date] ?? { date, revenue: 0, bookings: 0 });
    }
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
    const from = new Date();
    from.setMonth(from.getMonth() - 11);
    from.setDate(1);
    from.setHours(0, 0, 0, 0);

    const monthKey = sql`to_char(${reservations.arrivalDate} AT TIME ZONE ${TZ}, 'YYYY-MM')`;
    const rows = await db.select({
      month: monthKey.as('month'),
      revenue: sql`SUM(${revenueExpr})`.mapWith(Number),
      bookings: count(),
      nights: sql`COALESCE(SUM(${reservations.daysOfStay}), 0)`.mapWith(Number),
    }).from(reservations)
      .innerJoin(roomDetails, eq(reservations.roomTypeId, roomDetails.id))
      .where(and(eq(reservations.cancelled, false), gte(reservations.arrivalDate, from)))
      .groupBy(monthKey)
      .orderBy(monthKey);

    // Ensure all 12 months are present
    const map = Object.fromEntries(rows.map(r => [r.month, r]));
    const summary = [];
    for (let i = 0; i < 12; i++) {
      const d = new Date(from);
      d.setMonth(d.getMonth() + i);
      const key = d.toISOString().slice(0, 7);
      summary.push(map[key] ?? { month: key, revenue: 0, bookings: 0, nights: 0 });
    }
    res.json({ summary });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};
