import { and, count, eq, gte, lt, sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { users, rooms, reservations, roomDetails } from '../db/schema.js';
import { inInventory } from '../utils/roomInventory.js';

const db = getDb();

export const dashboard = async (req, res) => {
  try {
    // Retrieve user details from the database using the authenticated user ID
    const [user] = await db.select().from(users).where(eq(users.id, req.user.id));

    // Send user details to the dashboard view
    res.status(200).json({
      user: {
        displayName: user.fname,
        id: user.id,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Booked revenue per arrival day for the last seven days, today last.
export const getWeeklyRevenue = async (req, res) => {
  try {
    const end = new Date(); end.setHours(0, 0, 0, 0); end.setDate(end.getDate() + 1);
    const start = new Date(end); start.setDate(start.getDate() - 7);
    const rows = await db.select({ arrival: reservations.arrivalDate, nights: reservations.daysOfStay, price: roomDetails.price })
      .from(reservations)
      .leftJoin(roomDetails, eq(reservations.roomTypeId, roomDetails.id))
      .where(and(gte(reservations.arrivalDate, start), lt(reservations.arrivalDate, end), eq(reservations.cancelled, false)));

    const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return { date: localDay(d), revenue: 0 }; });
    for (const r of rows) {
      const day = days.find((d) => d.date === localDay(new Date(r.arrival)));
      if (day) day.revenue += r.nights * (r.price ?? 0);
    }
    res.status(200).json({ days });
  } catch (error) {
    res.status(500).json({ error: 'Error fetching weekly revenue.' });
  }
};

export const getOccupancy = async (req, res) => {
  try {
    const [{ total: totalRooms }] = await db.select({ total: count() }).from(rooms).where(inInventory);
    const [{ total: occupiedRooms }] = await db.select({ total: count() }).from(rooms).where(and(inInventory, eq(rooms.roomStatus, "Occupied")));

    const occupancyPercentage = totalRooms > 0 ? (occupiedRooms / totalRooms) * 100 : 0;

    res.status(200).json({
      total: totalRooms,
      occupied: occupiedRooms,
      rate: Math.round(occupancyPercentage),
    });
  } catch (error) {
    res.status(500).json({ error: "Error fetching room occupancy data." });
  }
};

export const getCurrentGuests = async (req, res) => {
  try {
    const [row] = await db.select({
      totalAdults: sql`COALESCE(SUM(${reservations.numAdults}), 0)`.mapWith(Number),
      totalChildren: sql`COALESCE(SUM(${reservations.numChildren}), 0)`.mapWith(Number),
      totalGuests: sql`COALESCE(SUM(${reservations.numAdults} + ${reservations.numChildren}), 0)`.mapWith(Number),
    }).from(reservations).where(and(eq(reservations.checkedIn, true), eq(reservations.checkedOut, false)));

    const { totalAdults = 0, totalChildren = 0, totalGuests = 0 } = row || {};

    res.status(200).json({ count: totalGuests, adults: totalAdults, children: totalChildren });
  } catch (error) {
    res.status(500).json({ error: "Error fetching current guests data." });
  }
};

export const getExpectedArrivals = async (req, res) => {
  try {
    const today = new Date().toISOString().split('T')[0]; // Format date to 'YYYY-MM-DD'

    const [{ total: expectedArrivals }] = await db.select({ total: count() }).from(reservations).where(and(
      eq(reservations.arrivalDate, new Date(today)), // Match today's arrival date
      eq(reservations.checkedIn, false), // Only include reservations that haven't checked in
    ));

    res.status(200).json({ count: expectedArrivals });
  } catch (error) {
    res.status(500).json({ error: "Error fetching expected arrivals data." });
  }
};

export const getExpectedDepartures = async (req, res) => {
  try {
    const today = new Date().toISOString().split('T')[0]; // Format date to 'YYYY-MM-DD'

    const [{ total: expectedDepartures }] = await db.select({ total: count() }).from(reservations).where(and(
      eq(reservations.departureDate, new Date(today)), // Match today's departure date
      eq(reservations.checkedOut, false), // Only include reservations that haven't checked out
    ));

    res.status(200).json({ count: expectedDepartures });
  } catch (error) {
    res.status(500).json({ error: "Error fetching expected departures data." });
  }
};

export const getDailyRevenue = async (req, res) => {
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    const [row] = await db.select({
      revenue: sql`COALESCE(SUM(${reservations.daysOfStay} * ${roomDetails.price}), 0)`.mapWith(Number),
    }).from(reservations)
      .innerJoin(roomDetails, eq(reservations.roomTypeId, roomDetails.id))
      .where(and(
        eq(reservations.checkedIn, true),
        eq(reservations.checkedOut, true),
        gte(reservations.departureDate, today),
        lt(reservations.departureDate, tomorrow),
      ));

    res.status(200).json({ revenue: row?.revenue ?? 0 });
  } catch (error) {
    res.status(500).json({ error: "Error calculating daily revenue" });
  }
};
