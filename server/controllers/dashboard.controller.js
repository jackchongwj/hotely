import { and, count, eq, sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { users, rooms, reservations } from '../db/schema.js';
import { inInventory } from '../utils/roomInventory.js';
import { addDaysKey } from '../utils/stayNights.js';
import { getBusinessDate } from '../services/businessDate.service.js';
import { earnedByDay } from '../services/revenue.service.js';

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

// Room revenue earned on each of the last seven days (a night counts once the guest has checked in), today last.
export const getWeeklyRevenue = async (req, res) => {
  try {
    const today = await getBusinessDate();
    const dates = Array.from({ length: 7 }, (_, i) => addDaysKey(today, i - 6));
    const earned = Object.fromEntries((await earnedByDay(dates[0], today)).map((r) => [r.date, r.revenue]));
    res.status(200).json({ days: dates.map((date) => ({ date, revenue: earned[date] ?? 0 })) });
  } catch (error) {
    res.status(500).json({ error: error.message });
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
    const today = await getBusinessDate();
    const [row] = await earnedByDay(today, today);
    res.status(200).json({ revenue: row?.revenue ?? 0 });
  } catch (error) {
    res.status(500).json({ error: "Error calculating daily revenue" });
  }
};
