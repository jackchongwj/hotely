import { eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { reservations, guests, roomDetails, housekeeping, rooms, users } from '../db/schema.js';
import { stayRoomCharge } from '../utils/stayNights.js';

const db = getDb();

const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
const toCSV = (headers, rows) =>
  [headers.map(esc).join(','), ...rows.map(r => r.map(esc).join(','))].join('\n');

export const exportReservations = async (req, res) => {
  try {
    const rows = await db.select({
      reservationId: reservations.reservationId,
      arrivalDate: reservations.arrivalDate,
      departureDate: reservations.departureDate,
      daysOfStay: reservations.daysOfStay,
      bookingChannel: reservations.bookingChannel,
      checkedIn: reservations.checkedIn,
      checkedOut: reservations.checkedOut,
      cancelled: reservations.cancelled,
      earlyCheckIn: reservations.earlyCheckIn,
      lateCheckOut: reservations.lateCheckOut,
      createdAt: reservations.createdAt,
      guestFirstName: guests.firstName,
      guestLastName: guests.lastName,
      guestCustomerId: guests.customerId,
      roomTypeName: roomDetails.name,
      roomCharge: stayRoomCharge,
    }).from(reservations)
      .leftJoin(guests, eq(reservations.customerId, guests.id))
      .leftJoin(roomDetails, eq(reservations.roomTypeId, roomDetails.id));

    const headers = ['Reservation ID','Guest','Customer ID','Room Type','Arrival','Departure','Nights','Channel','Status','Total','Early Check-In','Late Check-Out','Created'];
    const csvRows = rows.map(r => {
      const status = r.cancelled ? 'Cancelled' : r.checkedOut ? 'Checked Out' : r.checkedIn ? 'Checked In' : 'Confirmed';
      return [
        r.reservationId,
        r.guestFirstName ? `${r.guestFirstName} ${r.guestLastName}` : '',
        r.guestCustomerId ?? '',
        r.roomTypeName ?? '',
        r.arrivalDate?.toISOString().slice(0,10) ?? '',
        r.departureDate?.toISOString().slice(0,10) ?? '',
        r.daysOfStay ?? '',
        r.bookingChannel ?? '',
        status,
        r.roomCharge,
        r.earlyCheckIn ? 'Yes' : 'No',
        r.lateCheckOut ? 'Yes' : 'No',
        r.createdAt?.toISOString().slice(0,10) ?? '',
      ];
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="reservations.csv"');
    res.send(toCSV(headers, csvRows));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const exportGuests = async (req, res) => {
  try {
    const rows = await db.select().from(guests);
    const headers = ['Customer ID','First Name','Last Name','Email','Phone','Country','Identification','Date of Birth','Address','Notes'];
    const csvRows = rows.map(g => [
      g.customerId, g.firstName, g.lastName, g.email, g.phone,
      g.nationality, g.identification,
      g.dateOfBirth instanceof Date ? g.dateOfBirth.toISOString().slice(0,10) : (g.dateOfBirth ?? ''),
      g.address, g.notes ?? '',
    ]);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="guests.csv"');
    res.send(toCSV(headers, csvRows));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const exportHousekeeping = async (req, res) => {
  try {
    const rows = await db.select({
      type: housekeeping.type,
      category: housekeeping.category,
      description: housekeeping.description,
      priority: housekeeping.priority,
      status: housekeeping.status,
      dueDate: housekeeping.dueDate,
      createdDate: housekeeping.createdDate,
      roomNumber: rooms.roomNumber,
      userFname: users.fname,
      userLname: users.lname,
    }).from(housekeeping)
      .leftJoin(rooms, eq(housekeeping.roomId, rooms.id))
      .leftJoin(users, eq(housekeeping.assignedToId, users.id));

    const headers = ['Type','Category','Description','Room','Priority','Status','Assigned To','Due Date','Created'];
    const csvRows = rows.map(t => [
      t.type, t.category ?? 'Housekeeping', t.description,
      t.roomNumber ?? '', t.priority, t.status,
      t.userFname ? `${t.userFname} ${t.userLname}` : '',
      t.dueDate ? new Date(t.dueDate).toISOString().slice(0,10) : '',
      t.createdDate ? new Date(t.createdDate).toISOString().slice(0,10) : '',
    ]);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="housekeeping.csv"');
    res.send(toCSV(headers, csvRows));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};
