import { and, asc, eq, gt, lt } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { rooms, roomDetails, reservations, guests } from '../db/schema.js';
import { toClient } from '../utils/serialize.js';

const db = getDb();
const roomTypeAlias = { id: roomDetails.id, name: roomDetails.name };

export const getCalendar = async (req, res) => {
  try {
    const { start, end } = req.query;
    if (!start || !end) return res.status(400).json({ message: 'start and end query params required' });

    const rangeStart = new Date(start); rangeStart.setHours(0, 0, 0, 0);
    const rangeEnd   = new Date(end);   rangeEnd.setHours(23, 59, 59, 999);

    const [roomRows, reservationRows] = await Promise.all([
      db.select({
        id: rooms.id,
        roomNumber: rooms.roomNumber,
        roomStatus: rooms.roomStatus,
        roomTypeId: roomTypeAlias.id,
        roomTypeName: roomTypeAlias.name,
      }).from(rooms)
        .leftJoin(roomDetails, eq(rooms.roomTypeId, roomDetails.id))
        .orderBy(asc(rooms.roomNumber)),

      db.select({
        id: reservations.id,
        reservationId: reservations.reservationId,
        roomId: reservations.roomId,
        arrivalDate: reservations.arrivalDate,
        departureDate: reservations.departureDate,
        checkedIn: reservations.checkedIn,
        checkedOut: reservations.checkedOut,
        customerFirstName: guests.firstName,
        customerLastName: guests.lastName,
        roomTypeId: roomTypeAlias.id,
        roomTypeName: roomTypeAlias.name,
      }).from(reservations)
        .leftJoin(guests, eq(reservations.customerId, guests.id))
        .leftJoin(roomDetails, eq(reservations.roomTypeId, roomDetails.id))
        .where(and(
          eq(reservations.cancelled, false),
          lt(reservations.arrivalDate, rangeEnd),
          gt(reservations.departureDate, rangeStart),
        )),
    ]);

    const shapeReservation = (r) => ({
      _id: r.id,
      reservationId: r.reservationId,
      customerId: r.customerFirstName ? { firstName: r.customerFirstName, lastName: r.customerLastName } : null,
      roomType: r.roomTypeId ? { _id: r.roomTypeId, name: r.roomTypeName } : null,
      arrivalDate: r.arrivalDate,
      departureDate: r.departureDate,
      checkedIn: r.checkedIn,
      checkedOut: r.checkedOut,
    });

    // Separate assigned (checked-in, has specific room) from unassigned
    const assignedMap = {};
    const unassigned  = [];

    for (const r of reservationRows) {
      const shaped = shapeReservation(r);
      if (r.roomId) {
        if (!assignedMap[r.roomId]) assignedMap[r.roomId] = [];
        assignedMap[r.roomId].push(shaped);
      } else {
        unassigned.push(shaped);
      }
    }

    const roomsData = roomRows.map(room => ({
      _id:          room.id,
      roomNumber:   room.roomNumber,
      roomType:     room.roomTypeId ? { _id: room.roomTypeId, name: room.roomTypeName } : null,
      roomStatus:   room.roomStatus,
      reservations: assignedMap[room.id] ?? [],
    }));

    res.json({ rooms: toClient(roomsData), unassigned: toClient(unassigned) });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};
