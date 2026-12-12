import { and, eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { rooms, roomDetails, housekeeping, reservations, guests } from '../db/schema.js';
import { toClient } from '../utils/serialize.js';

const db = getDb();

const ROOM_TYPE_SHAPE = { id: roomDetails.id, name: roomDetails.name, description: roomDetails.description, price: roomDetails.price };
const HOUSEKEEPING_SHAPE = {
  id: housekeeping.id, type: housekeeping.type, description: housekeeping.description,
  status: housekeeping.status, priority: housekeeping.priority, assignedToId: housekeeping.assignedToId,
  createdDate: housekeeping.createdDate, dueDate: housekeeping.dueDate, completedDate: housekeeping.completedDate,
  roomId: housekeeping.roomId, category: housekeeping.category,
};

// Fetch available rooms by room type — dead endpoint from the current
// client (not called via api.ts), ported as-is including the raw-array
// (unwrapped) response shape.
export const getAvailableRooms = async (req, res) => {
  try {
    const { roomType } = req.query;
    const availableRooms = await db.select().from(rooms).where(and(
      eq(rooms.roomTypeId, roomType),
      eq(rooms.roomStatus, 'Vacant'),
      eq(rooms.isDeleted, false),
    ));
    res.status(200).json(toClient(availableRooms));
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

// GET /api/room-rack
export const getAllRooms = async (req, res) => {
  try {
    const rows = await db.select({
      id: rooms.id,
      roomNumber: rooms.roomNumber,
      roomStatus: rooms.roomStatus,
      isDeleted: rooms.isDeleted,
      roomType: ROOM_TYPE_SHAPE,
      housekeeping: HOUSEKEEPING_SHAPE,
      currentReservation: {
        id: reservations.id,
        reservationId: reservations.reservationId,
        customerId: { id: guests.id, firstName: guests.firstName, lastName: guests.lastName, customerId: guests.customerId },
      },
    }).from(rooms)
      .leftJoin(roomDetails, eq(rooms.roomTypeId, roomDetails.id))
      .leftJoin(housekeeping, eq(rooms.housekeepingId, housekeeping.id))
      .leftJoin(reservations, eq(rooms.currentReservationId, reservations.id))
      .leftJoin(guests, eq(reservations.customerId, guests.id))
      .where(eq(rooms.isDeleted, false));

    res.status(200).json({ rooms: toClient(rows) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

// POST /api/room-rack
export const createRoom = async (req, res) => {
  try {
    const [existingRoom] = await db.select().from(rooms).where(eq(rooms.roomNumber, req.body.roomNumber));
    if (existingRoom) {
      return res.status(409).json({ message: "Room number already exists" });
    }
    const [room] = await db.insert(rooms).values(req.body).returning();
    res.status(201).json({ message: "Room created successfully", room: toClient(room) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

// PUT /api/room-rack/:id
export const updateRoom = async (req, res) => {
  try {
    const { id } = req.params;
    const { roomStatus, housekeeping: housekeepingId } = req.body;
    const updates = {};
    if (roomStatus !== undefined) updates.roomStatus = roomStatus;
    if (housekeepingId !== undefined) updates.housekeepingId = housekeepingId;
    const [room] = await db.update(rooms).set(updates).where(eq(rooms.id, id)).returning();
    if (!room) {
      res.status(404).json({ message: "Room not found" });
      return;
    }
    res.status(200).json({ message: "Room updated successfully", room: toClient(room) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

// DELETE /api/room-rack/:id
export const deleteRoom = async (req, res) => {
  try {
    const { id } = req.params;
    const [room] = await db.update(rooms).set({ isDeleted: true }).where(eq(rooms.id, id)).returning();
    if (!room) {
      res.status(404).json({ message: "Room not found" });
      return;
    }
    res.status(200).json({ message: "Room deleted successfully", room: toClient(room) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};
