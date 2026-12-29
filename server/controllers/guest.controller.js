import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { and, asc, count, desc, eq, ilike, inArray, or } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { guests, guestDocuments, reservations, roomDetails, rooms } from '../db/schema.js';
import { toClient } from '../utils/serialize.js';
import { sortClause } from '../utils/sorting.js';
import { nextCustomerId } from '../db/sequences.js';
import { toDate } from '../utils/dates.js';
import { stayRoomCharge } from '../utils/stayNights.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const db = getDb();

const GUEST_SORT = {
  customerId: guests.customerId, name: guests.lastName, email: guests.email, phone: guests.phone, country: guests.nationality,
};

// Guest documents live in a child table. Every guest-shaped response re-attaches
// them with a second query rather than a join, to keep the pagination/count
// queries on `guests` simple.
async function attachDocuments(guestRows) {
  const list = Array.isArray(guestRows) ? guestRows : [guestRows];
  if (!list.length) return guestRows;
  const ids = list.map(g => g.id);
  const docs = await db.select().from(guestDocuments).where(inArray(guestDocuments.guestId, ids));
  const byGuest = {};
  for (const d of docs) (byGuest[d.guestId] ??= []).push(d);
  const withDocs = list.map(g => ({ ...g, documents: byGuest[g.id] ?? [] }));
  return Array.isArray(guestRows) ? withDocs : withDocs[0];
}

export const getAllGuests = async (req, res) => {
  try {
    const page   = Math.max(1, parseInt(req.query.page)  || 1);
    const limit  = Math.min(500, Math.max(1, parseInt(req.query.limit) || 20));
    const search = req.query.search?.trim();
    const skip   = (page - 1) * limit;

    const conditions = [eq(guests.isDeleted, false)];
    if (search) {
      conditions.push(or(
        ilike(guests.firstName, `%${search}%`),
        ilike(guests.lastName, `%${search}%`),
        ilike(guests.email, `%${search}%`),
        ilike(guests.customerId, `%${search}%`),
      ));
    }
    const where = and(...conditions);

    const [rows, [{ total }]] = await Promise.all([
      db.select().from(guests).where(where)
        .orderBy(...(Object.hasOwn(GUEST_SORT, req.query.sort)
          ? sortClause(req.query, GUEST_SORT, 'name', guests.id)
          : [asc(guests.lastName), asc(guests.firstName)]))
        .offset(skip).limit(limit),
      db.select({ total: count() }).from(guests).where(where),
    ]);

    res.status(200).json({ guests: toClient(await attachDocuments(rows)), total, page, pages: Math.ceil(total / limit) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

export const checkDuplicates = async (req, res) => {
  try {
    const { firstName, lastName, identification } = req.query;
    const conditions = [];
    if (firstName && lastName) {
      conditions.push(and(ilike(guests.firstName, firstName.trim()), ilike(guests.lastName, lastName.trim())));
    }
    if (identification && identification.trim()) {
      conditions.push(eq(guests.identification, identification.trim()));
    }
    if (!conditions.length) return res.json({ duplicates: [] });
    const duplicates = await db.select().from(guests)
      .where(and(or(...conditions), eq(guests.isDeleted, false)))
      .limit(5);
    res.json({ duplicates: toClient(await attachDocuments(duplicates)) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

export const createGuest = async (req, res) => {
  try {
    const customerId = await nextCustomerId();
    const [guest] = await db.insert(guests).values({ customerId, ...req.body, dateOfBirth: toDate(req.body.dateOfBirth) }).returning();
    res.status(201).json({ message: 'Guest created successfully', guest: toClient(await attachDocuments(guest)) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

export const updateGuest = async (req, res) => {
  try {
    const { id } = req.params;
    const updates = { ...req.body };
    if (updates.dateOfBirth !== undefined) updates.dateOfBirth = toDate(updates.dateOfBirth);
    const [guest] = await db.update(guests).set(updates).where(eq(guests.id, id)).returning();
    if (!guest) throw new Error('Guest not found');
    res.status(200).json({ message: 'Guest updated successfully', guest: toClient(await attachDocuments(guest)) });
  } catch (error) {
    res.status(404).json({ message: error.message });
  }
};

export const deleteGuest = async (req, res) => {
  try {
    const { id } = req.params;
    const [guest] = await db.update(guests).set({ isDeleted: true }).where(eq(guests.id, id)).returning();
    if (!guest) throw new Error('Guest not found');
    res.status(200).json({ message: 'Guest deleted successfully', guest: toClient(await attachDocuments(guest)) });
  } catch (error) {
    res.status(404).json({ message: error.message });
  }
};

export const getGuestReservations = async (req, res) => {
  try {
    const { id } = req.params;
    const rows = await db.select({
      id: reservations.id,
      reservationId: reservations.reservationId,
      customerId: reservations.customerId,
      numAdults: reservations.numAdults,
      numChildren: reservations.numChildren,
      arrivalDate: reservations.arrivalDate,
      departureDate: reservations.departureDate,
      daysOfStay: reservations.daysOfStay,
      roomCharge: stayRoomCharge,
      bookingChannel: reservations.bookingChannel,
      checkedIn: reservations.checkedIn,
      checkedOut: reservations.checkedOut,
      cancelled: reservations.cancelled,
      earlyCheckIn: reservations.earlyCheckIn,
      lateCheckOut: reservations.lateCheckOut,
      noShow: reservations.noShow,
      createdAt: reservations.createdAt,
      roomType: { id: roomDetails.id, name: roomDetails.name, description: roomDetails.description, price: roomDetails.price },
      room: { id: rooms.id, roomNumber: rooms.roomNumber, roomStatus: rooms.roomStatus, roomTypeId: rooms.roomTypeId, isDeleted: rooms.isDeleted },
    }).from(reservations)
      .leftJoin(roomDetails, eq(reservations.roomTypeId, roomDetails.id))
      .leftJoin(rooms, eq(reservations.roomId, rooms.id))
      .where(eq(reservations.customerId, id))
      .orderBy(desc(reservations.arrivalDate));
    res.status(200).json({ reservations: toClient(rows) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

export const uploadDocument = async (req, res) => {
  try {
    const { id } = req.params;
    if (!req.file) return res.status(400).json({ message: 'No file uploaded' });
    const [guest] = await db.select().from(guests).where(eq(guests.id, id));
    if (!guest) return res.status(404).json({ message: 'Guest not found' });
    await db.insert(guestDocuments).values({ guestId: id, filename: req.file.filename, originalName: req.file.originalname });
    res.json({ message: 'Document uploaded', guest: toClient(await attachDocuments(guest)) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

export const deleteDocument = async (req, res) => {
  try {
    const { id, docId } = req.params;
    const [guest] = await db.select().from(guests).where(eq(guests.id, id));
    if (!guest) return res.status(404).json({ message: 'Guest not found' });

    const [doc] = await db.select().from(guestDocuments).where(eq(guestDocuments.id, docId));
    if (doc?.filename) {
      const filePath = path.join(__dirname, '../uploads', doc.filename);
      fs.unlink(filePath, () => {});
    }

    await db.delete(guestDocuments).where(eq(guestDocuments.id, docId));
    res.json({ message: 'Document deleted' });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};
