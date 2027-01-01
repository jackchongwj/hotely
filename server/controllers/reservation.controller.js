import { and, asc, count, eq, gt, ilike, lt, ne, or, sql } from 'drizzle-orm';
import { getDb } from "../db/client.js";
import { reservations, rooms, guests, roomDetails, housekeeping, ratePlans, reservationNights, companies } from "../db/schema.js";
import { nextReservationId } from "../db/sequences.js";
import { settleDepositOnCancel } from "../services/deposits.service.js";
import { toClient } from "../utils/serialize.js";
import { sortClause } from "../utils/sorting.js";
import { toDate } from "../utils/dates.js";
import { notifyAll } from "../services/notification.service.js";
import { logActivity } from "../services/activityLog.service.js";
import { sendBookingConfirmation, sendCheckInConfirmation, sendCheckOutSummary } from "../services/email.service.js";
import { sendCancellationEmail } from "../services/paymentEmails.js";
import { inInventory } from '../utils/roomInventory.js';
import { syncNights, stayRoomCharge, dateKey } from '../utils/stayNights.js';
import { getBusinessDate, dayRange } from '../services/businessDate.service.js';
import { earnedByDay } from '../services/revenue.service.js';
import { priceStay, packageSnapshot } from '../services/ratePlans.service.js';
import { companyForBooking } from './companies.controller.js';
import { guestInvoiceOf } from '../services/folioWindows.service.js';
import { windowForRoom } from '../services/routingRules.service.js';
import { ensureOwedInvoice, refreshStayInvoices } from './invoice.controller.js';

const db = getDb();

// Returns availability for a room type over a date range.
// Pass excludeId to ignore an existing reservation (used when editing).
// Pass tx to run inside a Postgres transaction.
const checkAvailability = async (roomTypeId, arrival, departure, excludeId = null, tx = null) => {
  const conn = tx ?? db;
  const [{ total: totalRooms }] = await conn.select({ total: count() }).from(rooms).where(and(eq(rooms.roomTypeId, roomTypeId), inInventory));
  if (totalRooms === 0) return { ok: false, total: 0, booked: 0 };

  const conditions = [
    eq(reservations.roomTypeId, roomTypeId),
    eq(reservations.cancelled, false),
    lt(reservations.arrivalDate, toDate(departure)),
    gt(reservations.departureDate, toDate(arrival)),
  ];
  if (excludeId) conditions.push(ne(reservations.id, excludeId));
  const [{ total: booked }] = await conn.select({ total: count() }).from(reservations).where(and(...conditions));
  return { ok: booked < totalRooms, total: totalRooms, booked };
};

// A booking may name the room it wants. The room must be of the booked type and free on those dates.
const checkRequestedRoom = async (roomId, roomType, arrival, departure, tx) => {
  const [room] = await tx.select().from(rooms).where(and(eq(rooms.id, roomId), eq(rooms.isDeleted, false)));
  if (!room) throw Object.assign(new Error('Room not found'), { status: 404 });
  if (room.roomTypeId !== roomType.id) throw Object.assign(new Error(`Room ${room.roomNumber} is not a ${roomType.name} room`), { status: 422 });
  const [{ total: clashes }] = await tx.select({ total: count() }).from(reservations).where(and(
    eq(reservations.roomId, roomId),
    eq(reservations.cancelled, false),
    eq(reservations.checkedOut, false),
    lt(reservations.arrivalDate, toDate(departure)),
    gt(reservations.departureDate, toDate(arrival)),
  ));
  if (clashes > 0) throw Object.assign(new Error(`Room ${room.roomNumber} is already reserved for these dates`), { status: 409 });
};

const GUEST_SHAPE = {
  id: guests.id, customerId: guests.customerId, firstName: guests.firstName, lastName: guests.lastName,
  phone: guests.phone, email: guests.email, identification: guests.identification, dateOfBirth: guests.dateOfBirth,
  nationality: guests.nationality, address: guests.address, notes: guests.notes, isDeleted: guests.isDeleted,
};
const ROOM_TYPE_SHAPE = { id: roomDetails.id, name: roomDetails.name, description: roomDetails.description, price: roomDetails.price };
const ROOM_SHAPE = { id: rooms.id, roomNumber: rooms.roomNumber, roomTypeId: rooms.roomTypeId, roomStatus: rooms.roomStatus, housekeepingId: rooms.housekeepingId, currentReservationId: rooms.currentReservationId, isDeleted: rooms.isDeleted };

const RESERVATION_WITH_JOINS_COLUMNS = {
  id: reservations.id,
  reservationId: reservations.reservationId,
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
  modifiedAt: reservations.modifiedAt,
  ratePlan: { id: ratePlans.id, code: ratePlans.code, name: ratePlans.name },
  company: sql`case when ${companies.id} is null then null else json_build_object('_id', ${companies.id}, 'name', ${companies.name}) end`,
  customerId: GUEST_SHAPE,
  roomType: ROOM_TYPE_SHAPE,
  room: ROOM_SHAPE,
};

function withJoins(query) {
  return query
    .leftJoin(guests, eq(reservations.customerId, guests.id))
    .leftJoin(roomDetails, eq(reservations.roomTypeId, roomDetails.id))
    .leftJoin(ratePlans, eq(reservations.ratePlanId, ratePlans.id))
    .leftJoin(companies, eq(reservations.companyId, companies.id))
    .leftJoin(rooms, eq(reservations.roomId, rooms.id));
}

// Money on the Billing page, summed over every reservation rather than one page of them.
// Today's revenue is the nights earned today; the total is the full room charge of every stay that has checked out.
export const getReservationSummary = async (req, res) => {
  try {
    const sum = (condition) => sql`coalesce(sum(${stayRoomCharge}) filter (where ${condition}), 0)`.mapWith(Number);
    const today = await getBusinessDate();
    const [[row], [tonight]] = await Promise.all([
      db.select({
        totalRevenue: sum(sql`${reservations.checkedOut}`),
        pending: sum(sql`not ${reservations.checkedIn} and not ${reservations.cancelled}`),
      }).from(reservations),
      earnedByDay(today, today),
    ]);
    res.status(200).json({ totalRevenue: row.totalRevenue, todayRevenue: tonight?.revenue ?? 0, pending: row.pending });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// The dashboard's "Today's Check-ins": the first few still to arrive, and how many there are in all.
export const getArrivalsToday = async (req, res) => {
  try {
    const { start, end } = dayRange(await getBusinessDate());
    const where = and(
      sql`${reservations.arrivalDate} >= ${start.toISOString()}::timestamptz`,
      sql`${reservations.arrivalDate} < ${end.toISOString()}::timestamptz`,
      eq(reservations.checkedIn, false),
      eq(reservations.cancelled, false),
    );
    const [rows, [{ total }]] = await Promise.all([
      withJoins(db.select(RESERVATION_WITH_JOINS_COLUMNS).from(reservations)).where(where).orderBy(asc(reservations.arrivalDate), asc(reservations.reservationId)).limit(5),
      db.select({ total: count() }).from(reservations).where(where),
    ]);
    res.status(200).json({ reservations: toClient(rows), count: total });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

export const getAllReservations = async (req, res) => {
  try {
    const page   = Math.max(1, parseInt(req.query.page)  || 1);
    const limit  = Math.min(200, Math.max(1, parseInt(req.query.limit) || 10));
    const skip   = (page - 1) * limit;
    const search = req.query.search?.trim();
    const status = req.query.status?.trim();

    const conditions = [];
    if (search) conditions.push(or(
      ilike(reservations.reservationId, `%${search}%`),
      ilike(guests.firstName, `%${search}%`),
      ilike(guests.lastName, `%${search}%`),
      ilike(sql`${guests.firstName} || ' ' || ${guests.lastName}`, `%${search}%`),
    ));
    if (status === 'Cancelled')   conditions.push(eq(reservations.cancelled, true));
    else if (status === 'Checked Out') conditions.push(eq(reservations.checkedOut, true));
    else if (status === 'Checked In')  conditions.push(eq(reservations.checkedIn, true), eq(reservations.checkedOut, false), eq(reservations.cancelled, false));
    else if (status === 'Confirmed')   conditions.push(eq(reservations.checkedIn, false), eq(reservations.checkedOut, false), eq(reservations.cancelled, false));
    const where = conditions.length ? and(...conditions) : undefined;

    const { start: today, end: tomorrow } = dayRange(await getBusinessDate());

    const sortPriority = sql`CASE
      WHEN (${reservations.arrivalDate} >= ${today.toISOString()} AND ${reservations.arrivalDate} < ${tomorrow.toISOString()})
        OR (${reservations.departureDate} >= ${today.toISOString()} AND ${reservations.departureDate} < ${tomorrow.toISOString()}) THEN 0
      WHEN ${reservations.checkedIn} = true AND ${reservations.checkedOut} = false THEN 1
      WHEN ${reservations.checkedIn} = false AND ${reservations.cancelled} = false THEN 2
      ELSE 3
    END`;

    // Desk order unless the user picked a column to sort by.
    const statusRank = sql`CASE WHEN ${reservations.cancelled} THEN 3 WHEN ${reservations.checkedOut} THEN 2 WHEN ${reservations.checkedIn} THEN 1 ELSE 0 END`;
    const sortable = {
      reservationId: reservations.reservationId, guest: guests.lastName, roomType: roomDetails.name, room: rooms.roomNumber,
      arrival: reservations.arrivalDate, departure: reservations.departureDate, nights: reservations.daysOfStay, status: statusRank,
    };
    const order = Object.hasOwn(sortable, req.query.sort)
      ? sortClause(req.query, sortable, 'arrival', reservations.id)
      : [sortPriority, asc(reservations.arrivalDate)];

    const [rows, [{ total }]] = await Promise.all([
      withJoins(db.select(RESERVATION_WITH_JOINS_COLUMNS).from(reservations))
        .where(where)
        .orderBy(...order)
        .offset(skip)
        .limit(limit),
      db.select({ total: count() }).from(reservations).leftJoin(guests, eq(reservations.customerId, guests.id)).where(where),
    ]);

    res.status(200).json({ reservations: toClient(rows), total, page, pages: Math.ceil(total / limit) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

const buildReservationData = (guest, roomType, body) => ({
  customerId:     guest.id,
  numAdults:      Number(body.numAdults),
  numChildren:    Number(body.numChildren),
  daysOfStay:     Number(body.daysOfStay),
  roomTypeId:     roomType.id,
  arrivalDate:    toDate(body.arrivalDate),
  departureDate:  toDate(body.departureDate),
  bookingChannel: body.bookingChannel,
});

/** Books a room type for a guest, refusing when it is full. Throws an error carrying `status` when it cannot. */
/** `override` sells the stay even when its rate plan forbids it: for an administrator, and for bookings a platform has already confirmed. */
export const bookRoom = async (guest, roomType, body, { override = false } = {}) => {
  let reservation;
  await db.transaction(async (tx) => {
    // Serializes concurrent booking attempts for the same room type.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${roomType.id}))`);

    const { ok, total, booked } = await checkAvailability(roomType.id, body.arrivalDate, body.departureDate, null, tx);
    if (!ok) {
      const err = new Error(`No ${roomType.name} rooms available for these dates (${booked}/${total} booked)`);
      err.status = 409;
      throw err;
    }
    if (body.roomId) await checkRequestedRoom(body.roomId, roomType, body.arrivalDate, body.departureDate, tx);
    const priced = await priceStay({ roomType, ratePlanId: body.ratePlanId, arrival: body.arrivalDate, departure: body.departureDate, adults: Number(body.numAdults), override }, tx);
    const reservationId = await nextReservationId();
    const data = buildReservationData(guest, roomType, body);
    [reservation] = await tx.insert(reservations).values({ reservationId, ...data, ratePlanId: priced.plan.id, companyId: body.companyId || null, packageLines: await packageSnapshot(priced.plan.id, tx), roomId: body.roomId || null }).returning();
    await syncNights(tx, reservation, priced.nights);
  });
  return reservation;
};

const canOverride = (req) => req.body?.overrideRestrictions === true && req.user?.role === 'Administrator';

export const createReservation = async (req, res) => {
  try {
    const [guest] = await db.select().from(guests).where(eq(guests.customerId, req.body.customerId));
    if (!guest) return res.status(404).json({ message: "Guest not found with this customerId" });

    const [roomType] = await db.select().from(roomDetails).where(eq(roomDetails.id, req.body.roomType));
    if (!roomType) return res.status(404).json({ message: "Room type not found" });

    let reservation;
    try {
      const body = { ...req.body };
      if (body.companyId) {
        const company = await companyForBooking(body.companyId);
        body.ratePlanId ||= company.ratePlanId ?? undefined;
      }
      reservation = await bookRoom(guest, roomType, body, { override: canOverride(req) });
    } catch (txErr) {
      if (txErr.status) return res.status(txErr.status).json({ message: txErr.message, violations: txErr.violations });
      throw txErr;
    }

    const [populated] = await withJoins(db.select(RESERVATION_WITH_JOINS_COLUMNS).from(reservations))
      .where(eq(reservations.id, reservation.id));

    notifyAll('new_booking', 'New Booking',
      `Reservation ${reservation.reservationId} created for ${guest.firstName} ${guest.lastName}`,
      '/booking/reservations').catch(() => {});
    logActivity(req, 'reservation_created', `Reservation ${reservation.reservationId} created for ${guest.firstName} ${guest.lastName}`, 'reservation', reservation.id);
    sendBookingConfirmation(guest, reservation, roomType.name).catch(() => {});

    res.status(201).json({ message: 'Reservation created successfully', reservation: toClient(populated) });
  } catch (error) {
    console.error("Error creating reservation:", error);
    res.status(400).json({ message: error.message });
  }
};

export const editReservation = async (req, res) => {
  try {
    const { id } = req.params;
    const [reservation] = await db.select().from(reservations).where(eq(reservations.id, id));
    if (!reservation) return res.status(404).json({ message: 'Reservation not found' });
    if (reservation.checkedIn || reservation.checkedOut || reservation.cancelled) {
      return res.status(400).json({ message: 'Only confirmed reservations can be edited' });
    }

    const { guestId, roomType, arrivalDate, departureDate, numAdults, numChildren, bookingChannel, ratePlanId } = req.body;

    const newRoomType  = roomType    || reservation.roomTypeId;
    const newArrival   = arrivalDate   || reservation.arrivalDate;
    const newDeparture = departureDate || reservation.departureDate;

    const { ok, total, booked } = await checkAvailability(newRoomType, newArrival, newDeparture, id);
    if (!ok) {
      const [rt] = await db.select().from(roomDetails).where(eq(roomDetails.id, newRoomType));
      return res.status(409).json({
        message: `No ${rt?.name ?? ''} rooms available for these dates (${booked}/${total} booked)`,
      });
    }

    const updates = {};
    if (guestId)       updates.customerId = guestId;
    if (roomType)      updates.roomTypeId = roomType;
    if (arrivalDate)   updates.arrivalDate   = toDate(arrivalDate);
    if (departureDate) updates.departureDate = toDate(departureDate);
    if (arrivalDate || departureDate) {
      const a = new Date(arrivalDate   || reservation.arrivalDate);
      const d = new Date(departureDate || reservation.departureDate);
      updates.daysOfStay = Math.max(1, Math.ceil((d - a) / 86400000));
    }
    if (numAdults  != null) updates.numAdults  = numAdults;
    if (numChildren != null) updates.numChildren = numChildren;
    if (bookingChannel) updates.bookingChannel = bookingChannel;
    if (req.body.companyId !== undefined && req.body.companyId !== reservation.companyId) {
      updates.companyId = req.body.companyId ? (await companyForBooking(req.body.companyId)).id : null;
    }

    const roomTypeChanged = !!updates.roomTypeId && updates.roomTypeId !== reservation.roomTypeId;
    const planChanged = !!ratePlanId && ratePlanId !== reservation.ratePlanId;
    const repriceAll = roomTypeChanged || planChanged;
    const datesChanged = !!(updates.arrivalDate || updates.departureDate);

    await db.transaction(async (tx) => {
      let priced = null;
      if (repriceAll || datesChanged) {
        const [type] = await tx.select().from(roomDetails).where(eq(roomDetails.id, newRoomType));
        const kept = new Set((await tx.select({ d: reservationNights.stayDate }).from(reservationNights).where(eq(reservationNights.reservationId, id))).map((n) => n.d));
        const arrivalSame = !updates.arrivalDate || dateKey(updates.arrivalDate) === dateKey(reservation.arrivalDate);
        const departureSame = !updates.departureDate || dateKey(updates.departureDate) === dateKey(reservation.departureDate);
        // A night that stays as it was is not held to a restriction added after it was sold.
        const ignore = repriceAll ? () => false : (v) =>
          ((v.code === 'closed' || v.code === 'no_rate') && kept.has(v.date)) ||
          (v.code === 'closed_to_arrival' && arrivalSame) || (v.code === 'closed_to_departure' && departureSame);
        priced = await priceStay({
          roomType: type, ratePlanId: ratePlanId || reservation.ratePlanId, arrival: newArrival, departure: newDeparture,
          adults: Number(numAdults ?? reservation.numAdults), ignore, override: canOverride(req), allowInactive: !planChanged,
        }, tx);
        updates.ratePlanId = priced.plan.id;
        if (planChanged) updates.packageLines = await packageSnapshot(priced.plan.id, tx);
      }
      await tx.update(reservations).set(updates).where(eq(reservations.id, id));
      if (priced) {
        const [after] = await tx.select().from(reservations).where(eq(reservations.id, id));
        await syncNights(tx, after, priced.nights, { repriceAll });
      }
    });
    const [updated] = await withJoins(db.select(RESERVATION_WITH_JOINS_COLUMNS).from(reservations))
      .where(eq(reservations.id, id));

    res.json({ message: 'Reservation updated successfully', reservation: toClient(updated) });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message, violations: error.violations });
    res.status(400).json({ message: error.message });
  }
};

export const cancelReservation = async (req, res) => {
  try {
    const { id } = req.params;
    const [before] = await db.select().from(reservations).where(eq(reservations.id, id));
    const [reservation] = await db.update(reservations).set({ cancelled: true }).where(eq(reservations.id, id)).returning();
    if (!reservation) return res.status(404).json({ message: "Reservation not found" });

    // Return or keep any deposit under the hotel's cut-off rule. A booking that was already cancelled settles nothing.
    let deposit = { action: 'none', amount: 0 };
    if (!before.cancelled) {
      try {
        deposit = await settleDepositOnCancel(id, { userId: req.user?.id });
      } catch (error) {
        console.error('Deposit settlement failed:', error);
        deposit = { action: 'error', amount: 0, message: error.message };
      }
    }
    const [g] = await db.select().from(guests).where(eq(guests.id, reservation.customerId));
    sendCancellationEmail(g, reservation, deposit);
    notifyAll('cancelled', 'Reservation Cancelled',
      `Reservation ${reservation.reservationId} for ${g ? `${g.firstName} ${g.lastName}` : 'Guest'} has been cancelled`,
      '/booking/reservations').catch(() => {});
    logActivity(req, 'reservation_cancelled', `Reservation ${reservation.reservationId} cancelled`, 'reservation', id);
    res.status(200).json({ message: "Reservation cancelled successfully", deposit });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

export const extendReservation = async (req, res) => {
  try {
    const { id } = req.params;
    const { departureDate } = req.body;
    if (!departureDate) return res.status(400).json({ message: 'departureDate is required' });

    const [reservation] = await db.select().from(reservations).where(eq(reservations.id, id));
    if (!reservation) return res.status(404).json({ message: 'Reservation not found' });
    if (reservation.cancelled || reservation.checkedOut)
      return res.status(400).json({ message: 'Cannot extend a cancelled or checked-out reservation' });

    const arrival   = new Date(reservation.arrivalDate);
    const departure = new Date(departureDate);
    const daysOfStay = Math.ceil((departure - arrival) / 86400000);
    if (daysOfStay <= 0) return res.status(400).json({ message: 'Departure must be after arrival' });

    const updated = await db.transaction(async (tx) => {
      const [type] = await tx.select().from(roomDetails).where(eq(roomDetails.id, reservation.roomTypeId));
      const oldDeparture = dateKey(reservation.departureDate);
      // Only the nights being added are checked: the stay already sold keeps what it was sold under.
      const ignore = (v) => (v.code === 'closed_to_arrival' || v.code === 'min_los' || ((v.code === 'closed' || v.code === 'no_rate') && v.date < oldDeparture));
      const priced = await priceStay({
        roomType: type, ratePlanId: reservation.ratePlanId, arrival: reservation.arrivalDate, departure,
        adults: reservation.numAdults, ignore, override: canOverride(req), allowInactive: true,
      }, tx);
      const [row] = await tx.update(reservations)
        .set({ departureDate: departure, daysOfStay, ratePlanId: priced.plan.id })
        .where(eq(reservations.id, id))
        .returning();
      await syncNights(tx, row, priced.nights);
      return row;
    });

    const [g] = await db.select().from(guests).where(eq(guests.id, updated.customerId));
    notifyAll('extended', 'Stay Extended',
      `${g ? `${g.firstName} ${g.lastName}` : 'Guest'} (${updated.reservationId}) extended to ${departure.toISOString().slice(0, 10)}`,
      '/booking/reservations').catch(() => {});

    res.status(200).json({ message: 'Reservation extended successfully', reservation: toClient(updated) });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message, violations: error.violations });
    res.status(400).json({ message: error.message });
  }
};

export const checkInReservation = async (req, res) => {
  try {
    const { id } = req.params;
    const { roomId } = req.body;
    if (!roomId) return res.status(400).json({ error: "Choose a room to check the guest into." });

    // Everything is decided inside one transaction, and the room is claimed with a conditional update,
    // so two desks checking in at once cannot both get the same room.
    const outcome = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(reservations).where(eq(reservations.id, id));
      if (!current) return { status: 404, error: "Reservation not found" };
      if (current.cancelled) return { status: 409, error: "This reservation is cancelled and cannot be checked in." };
      if (current.checkedOut) return { status: 409, error: "This guest has already checked out." };
      if (current.checkedIn) return { status: 409, error: "This guest is already checked in." };

      const [target] = await tx.select().from(rooms).where(eq(rooms.id, roomId));
      if (!target) return { status: 404, error: "Room not found" };
      if (current.roomTypeId && target.roomTypeId !== current.roomTypeId) {
        return { status: 422, error: "That room is not of the type that was booked." };
      }

      const [claimed] = await tx.update(rooms).set({ roomStatus: "Occupied", currentReservationId: id })
        .where(and(eq(rooms.id, roomId), eq(rooms.roomStatus, "Vacant"))).returning();
      if (!claimed) return { status: 409, error: `Room ${target.roomNumber} is not vacant (${target.roomStatus}).` };

      const roomWindowId = await windowForRoom(current, tx);
      const [updated] = await tx.update(reservations).set({ checkedIn: true, roomId, ...(roomWindowId ? { roomWindowId } : {}) }).where(eq(reservations.id, id)).returning();
      return { reservation: updated };
    });
    if (outcome.error) return res.status(outcome.status).json({ error: outcome.error });
    const { reservation } = outcome;
    // An invoice made before check-in (a deposit, say) was worked out with the room on the guest's bill.
    if (reservation.roomWindowId) await refreshStayInvoices(reservation.id, [reservation.roomWindowId]).catch((err) => console.error('Could not refresh the invoices after check-in:', err.message));
    if (reservation.roomWindowId) await ensureOwedInvoice(reservation.roomWindowId);

    const [g] = await db.select().from(guests).where(eq(guests.id, reservation.customerId));
    const [room] = await db.select().from(rooms).where(eq(rooms.id, roomId));
    notifyAll('check_in', 'Guest Checked In',
      `${g ? `${g.firstName} ${g.lastName}` : 'Guest'} (${reservation.reservationId}) checked into Room #${room?.roomNumber ?? '?'}`,
      '/guests/check-in-out').catch(() => {});
    logActivity(req, 'check_in', `${g ? `${g.firstName} ${g.lastName}` : 'Guest'} checked into Room #${room?.roomNumber ?? '?'} (${reservation.reservationId})`, 'reservation', id);
    sendCheckInConfirmation(g, reservation, room?.roomNumber).catch(() => {});

    res.status(200).json({ message: "Checked in successfully", reservation: toClient(reservation) });
  } catch (error) {
    res.status(500).json({ error: "Error during check-in." });
  }
};

export const scanReservation = async (req, res) => {
  try {
    const { code } = req.params;
    const [reservation] = await withJoins(db.select(RESERVATION_WITH_JOINS_COLUMNS).from(reservations))
      .where(eq(reservations.reservationId, code.trim().toUpperCase()));

    if (!reservation) return res.status(404).json({ message: `No reservation found for: ${code}` });

    // Return vacant rooms matching the room type for immediate check-in
    const vacantRooms = (!reservation.checkedIn && !reservation.cancelled)
      ? await db.select().from(rooms).where(and(
          eq(rooms.roomTypeId, reservation.roomType?.id),
          eq(rooms.roomStatus, 'Vacant'),
          eq(rooms.isDeleted, false),
        ))
      : [];

    res.json({ reservation: toClient(reservation), vacantRooms: toClient(vacantRooms) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

export const markNoShow = async (req, res) => {
  try {
    const { id } = req.params;
    const [reservation] = await db.select().from(reservations).where(eq(reservations.id, id));
    if (!reservation) return res.status(404).json({ message: 'Reservation not found' });
    if (reservation.checkedIn || reservation.checkedOut || reservation.cancelled) {
      return res.status(400).json({ message: 'Only confirmed reservations can be marked as no-show' });
    }
    const [updated] = await db.update(reservations).set({ noShow: true, cancelled: true }).where(eq(reservations.id, id)).returning();
    logActivity(req, 'reservation_cancelled', `Reservation ${updated.reservationId} marked as no-show`, 'reservation', id);
    res.json({ message: 'Reservation marked as no-show', reservation: toClient(updated) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

export const setReservationFlags = async (req, res) => {
  try {
    const { id } = req.params;
    const { earlyCheckIn, lateCheckOut } = req.body;
    const updates = {};
    if (earlyCheckIn !== undefined) updates.earlyCheckIn = earlyCheckIn;
    if (lateCheckOut !== undefined) updates.lateCheckOut = lateCheckOut;
    const [updated] = await db.update(reservations).set(updates).where(eq(reservations.id, id)).returning();
    if (!updated) return res.status(404).json({ message: 'Reservation not found' });
    res.json({ message: 'Flags updated', reservation: toClient(updated) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

export const checkOutReservation = async (req, res) => {
  try {
    const { id } = req.params;
    const [reservation] = await db.select().from(reservations).where(eq(reservations.id, id));
    if (!reservation) return res.status(404).json({ error: "Reservation not found" });
    if (reservation.checkedOut) return res.status(409).json({ error: "This guest has already checked out." });
    if (!reservation.checkedIn) return res.status(409).json({ error: "This guest has not checked in yet." });

    // An unpaid balance stops check-out unless staff confirm they want to carry on.
    if (req.body?.allowUnpaid !== true) {
      const invoice = await guestInvoiceOf(id);
      if (invoice && invoice.status !== 'void' && invoice.balance > 0) {
        return res.status(409).json({
          code: 'UNPAID_BALANCE', balance: invoice.balance, invoiceId: invoice.id,
          error: `This stay has an unpaid balance of ${invoice.balance.toFixed(2)}.`,
        });
      }
    }

    const [room] = await db.select().from(rooms).where(eq(rooms.currentReservationId, id));
    if (!room) return res.status(404).json({ error: "Room associated with this reservation not found" });

    await db.update(reservations).set({ checkedOut: true }).where(eq(reservations.id, id));
    await db.update(rooms).set({ roomStatus: "Vacant", currentReservationId: null }).where(eq(rooms.id, room.id));

    // Auto-create a post-checkout cleaning task
    db.insert(housekeeping).values({
      type:        'Cleaning',
      description: `Post-checkout cleaning — Room ${room.roomNumber} (${reservation.reservationId})`,
      priority:    'High',
      status:      'Pending',
      category:    'Housekeeping',
      roomId:      room.id,
    }).catch(() => {});

    const [g] = await db.select().from(guests).where(eq(guests.id, reservation.customerId));
    notifyAll('check_out', 'Guest Checked Out',
      `${g ? `${g.firstName} ${g.lastName}` : 'Guest'} (${reservation.reservationId}) has checked out`,
      '/guests/check-in-out').catch(() => {});
    logActivity(req, 'check_out', `${g ? `${g.firstName} ${g.lastName}` : 'Guest'} (${reservation.reservationId}) checked out`, 'reservation', id);
    sendCheckOutSummary(g, reservation).catch(() => {});

    res.status(200).json({ message: "Reservation checked out successfully" });
  } catch (error) {
    console.error("Error during check-out:", error);
    res.status(500).json({ error: "Error during check-out." });
  }
};
