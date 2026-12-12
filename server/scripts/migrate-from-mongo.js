// One-shot ETL: MongoDB Atlas -> Supabase Postgres.
//
// Re-runnable: truncates every target table (CASCADE handles child tables
// and FK order), resets the three business-key sequences back to their
// schema-defined start values, then reloads everything from Mongo.
// Nothing is ever written back to Mongo.
//
// Run with: node scripts/migrate-from-mongo.js

import 'dotenv/config';
import mongoose from 'mongoose';
import { randomUUID } from 'crypto';
import { sql } from 'drizzle-orm';
import { getDb, closeDb } from '../db/client.js';
import * as schema from '../db/schema.js';

const db = getDb();

// hex ObjectId string -> generated Postgres uuid, one map per collection
const idMaps = {
  roomDetails: new Map(),
  users: new Map(),
  guests: new Map(),
  rooms: new Map(),
  housekeeping: new Map(),
  reservations: new Map(),
  invoices: new Map(),
};

const newId = () => randomUUID();
const oid = (v) => (v == null ? null : String(v));
const date = (v) => (v == null ? null : new Date(v));
const num = (v) => (v == null ? null : Number(v));

async function truncateAndResetSequences() {
  const tableNames = Object.values(schema)
    .filter((t) => t && typeof t === 'object' && t[Symbol.for('drizzle:Name')])
    .map((t) => t[Symbol.for('drizzle:Name')]);
  await db.execute(sql.raw(`TRUNCATE TABLE ${tableNames.map((n) => `"${n}"`).join(', ')} RESTART IDENTITY CASCADE`));
  // Mongo's Counter stores the LAST value already consumed (e.g. seq:15 means
  // C0015/R0015 already exists), so Postgres must restart one past that, or
  // nextval() replays an already-used value — silently, since these business
  // keys have no unique constraint (ported that way to match Mongo exactly).
  await db.execute(sql`ALTER SEQUENCE customer_id_seq RESTART WITH 11`);
  await db.execute(sql`ALTER SEQUENCE reservation_id_seq RESTART WITH 16`);
  await db.execute(sql`ALTER SEQUENCE invoice_id_seq RESTART WITH 1`);
  console.log('Truncated all tables, reset sequences.');
}

async function migrateRoomDetails(mdb) {
  const docs = await mdb.collection('roomdetails').find({}).toArray();
  const rows = docs.map((d) => {
    const id = newId();
    idMaps.roomDetails.set(oid(d._id), id);
    return { id, name: d.name, description: d.description ?? null, price: num(d.price) };
  });
  if (rows.length) await db.insert(schema.roomDetails).values(rows);
  console.log(`room_details: ${rows.length}`);
}

async function migrateUsers(mdb) {
  const docs = await mdb.collection('users').find({}).toArray();
  const rows = docs.map((d) => {
    const id = newId();
    idMaps.users.set(oid(d._id), id);
    return {
      id,
      fname: d.fname,
      lname: d.lname,
      email: d.email,
      password: d.password,
      role: d.role,
      loginAttempts: d.loginAttempts ?? 0,
      lockUntil: date(d.lockUntil),
      createdAt: date(d.createdAt) ?? new Date(),
      updatedAt: date(d.updatedAt) ?? new Date(),
    };
  });
  if (rows.length) await db.insert(schema.users).values(rows);
  console.log(`users: ${rows.length}`);
}

async function migrateGuests(mdb) {
  const docs = await mdb.collection('guests').find({}).toArray();
  const rows = docs.map((d) => {
    const id = newId();
    idMaps.guests.set(oid(d._id), id);
    return {
      id,
      customerId: d.customerId,
      firstName: d.firstName,
      lastName: d.lastName,
      phone: d.phone,
      email: d.email,
      identification: d.identification,
      dateOfBirth: date(d.dateOfBirth),
      nationality: d.nationality,
      address: d.address,
      notes: d.notes ?? '',
      isDeleted: d.isDeleted ?? false,
    };
  });
  if (rows.length) await db.insert(schema.guests).values(rows);

  const docChildren = [];
  for (const d of docs) {
    for (const [i, doc] of (d.documents ?? []).entries()) {
      docChildren.push({
        id: newId(),
        guestId: idMaps.guests.get(oid(d._id)),
        filename: doc.filename ?? null,
        originalName: doc.originalName ?? null,
        uploadedAt: date(doc.uploadedAt) ?? new Date(),
      });
    }
  }
  if (docChildren.length) await db.insert(schema.guestDocuments).values(docChildren);
  console.log(`guests: ${rows.length}, guest_documents: ${docChildren.length}`);
}

async function migrateRooms(mdb) {
  const docs = await mdb.collection('rooms').find({}).toArray();
  const rows = docs.map((d) => {
    const id = newId();
    idMaps.rooms.set(oid(d._id), id);
    return {
      id,
      roomNumber: d.roomNumber,
      roomTypeId: idMaps.roomDetails.get(oid(d.roomType)),
      roomStatus: d.roomStatus ?? 'Vacant',
      housekeepingId: null, // filled in second pass below
      currentReservationId: null, // filled in second pass below
      isDeleted: d.isDeleted ?? false,
    };
  });
  if (rows.length) await db.insert(schema.rooms).values(rows);
  console.log(`rooms: ${rows.length} (circular FKs pending second pass)`);
  return docs; // keep raw docs around for the second pass
}

async function migrateHousekeeping(mdb) {
  const docs = await mdb.collection('housekeepings').find({}).toArray();
  const rows = docs.map((d) => {
    const id = newId();
    idMaps.housekeeping.set(oid(d._id), id);
    return {
      id,
      type: d.type,
      description: d.description,
      status: d.status,
      priority: d.priority,
      assignedToId: idMaps.users.get(oid(d.assignedTo)) ?? null,
      createdDate: date(d.createdDate) ?? new Date(),
      dueDate: date(d.dueDate),
      completedDate: date(d.completedDate),
      roomId: idMaps.rooms.get(oid(d.roomId)),
      category: d.category ?? 'Housekeeping',
    };
  });
  if (rows.length) await db.insert(schema.housekeeping).values(rows);
  console.log(`housekeeping: ${rows.length}`);
}

async function migrateReservations(mdb) {
  const docs = await mdb.collection('reservations').find({}).toArray();
  const rows = docs.map((d) => {
    const id = newId();
    idMaps.reservations.set(oid(d._id), id);
    return {
      id,
      reservationId: d.reservationId,
      customerId: idMaps.guests.get(oid(d.customerId)),
      numAdults: d.numAdults,
      numChildren: d.numChildren ?? null,
      arrivalDate: date(d.arrivalDate),
      departureDate: date(d.departureDate),
      daysOfStay: d.daysOfStay,
      roomTypeId: idMaps.roomDetails.get(oid(d.roomType)) ?? null,
      bookingChannel: d.bookingChannel,
      checkedIn: d.checkedIn ?? false,
      checkedOut: d.checkedOut ?? false,
      cancelled: d.cancelled ?? false,
      roomId: idMaps.rooms.get(oid(d.room)) ?? null,
      earlyCheckIn: d.earlyCheckIn ?? false,
      lateCheckOut: d.lateCheckOut ?? false,
      noShow: d.noShow ?? false,
      createdAt: date(d.created_at) ?? new Date(),
      modifiedAt: date(d.modified_at) ?? new Date(),
    };
  });
  if (rows.length) await db.insert(schema.reservations).values(rows);
  console.log(`reservations: ${rows.length}`);
}

async function fixRoomCircularRefs(roomDocs) {
  let updated = 0;
  for (const d of roomDocs) {
    const housekeepingId = idMaps.housekeeping.get(oid(d.housekeeping)) ?? null;
    const currentReservationId = idMaps.rooms.has(oid(d._id)) ? idMaps.reservations.get(oid(d.currentReservation)) ?? null : null;
    if (housekeepingId || currentReservationId) {
      await db.update(schema.rooms)
        .set({ housekeepingId, currentReservationId })
        .where(sql`${schema.rooms.id} = ${idMaps.rooms.get(oid(d._id))}`);
      updated++;
    }
  }
  console.log(`rooms: back-filled circular refs on ${updated} row(s)`);
}

async function migrateInvoices(mdb) {
  const docs = await mdb.collection('invoices').find({}).toArray();
  const rows = docs.map((d) => {
    const id = newId();
    idMaps.invoices.set(oid(d._id), id);
    return {
      id,
      invoiceNumber: d.invoiceNumber ?? null,
      reservationId: idMaps.reservations.get(oid(d.reservationId)),
      guestId: idMaps.guests.get(oid(d.guestId)) ?? null,
      subtotal: num(d.subtotal),
      taxRate: num(d.taxRate ?? 0),
      taxAmount: num(d.taxAmount ?? 0),
      total: num(d.total),
      status: d.status ?? 'draft',
      amountPaid: num(d.amountPaid ?? 0),
      balance: num(d.balance),
      dueDate: date(d.dueDate),
      notes: d.notes ?? '',
      sentAt: date(d.sentAt),
      createdAt: date(d.createdAt) ?? new Date(),
      updatedAt: date(d.updatedAt) ?? new Date(),
    };
  });
  if (rows.length) await db.insert(schema.invoices).values(rows);

  const lineItems = [];
  const payments = [];
  for (const d of docs) {
    const invoiceId = idMaps.invoices.get(oid(d._id));
    (d.lineItems ?? []).forEach((li, position) => {
      lineItems.push({
        id: newId(),
        invoiceId,
        position,
        description: li.description,
        quantity: num(li.quantity),
        unitPrice: num(li.unitPrice),
        total: num(li.total),
      });
    });
    (d.payments ?? []).forEach((p) => {
      payments.push({
        id: newId(),
        invoiceId,
        method: p.method,
        amount: num(p.amount),
        reference: p.reference ?? '',
        paidAt: date(p.paidAt) ?? new Date(),
        recordedById: idMaps.users.get(oid(p.recordedBy)) ?? null,
      });
    });
  }
  if (lineItems.length) await db.insert(schema.invoiceLineItems).values(lineItems);
  if (payments.length) await db.insert(schema.invoicePayments).values(payments);
  console.log(`invoices: ${rows.length}, invoice_line_items: ${lineItems.length}, invoice_payments: ${payments.length}`);
}

async function migrateFolios(mdb) {
  const docs = await mdb.collection('folios').find({}).toArray();
  const rows = docs.map((d) => ({
    id: newId(),
    reservationId: idMaps.reservations.get(oid(d.reservationId)),
    description: d.description,
    amount: num(d.amount),
    category: d.category ?? 'Other',
    addedById: idMaps.users.get(oid(d.addedBy)) ?? null,
    createdAt: date(d.createdAt) ?? new Date(),
    updatedAt: date(d.updatedAt) ?? new Date(),
  }));
  if (rows.length) await db.insert(schema.folios).values(rows);
  console.log(`folios: ${rows.length}`);
}

async function migrateMaintenanceTickets(mdb) {
  const docs = await mdb.collection('maintenancetickets').find({}).toArray();
  const rows = docs.map((d) => ({
    id: newId(),
    ticketNumber: d.ticketNumber ?? null,
    roomId: idMaps.rooms.get(oid(d.roomId)) ?? null,
    title: d.title,
    description: d.description ?? '',
    category: d.category ?? 'other',
    priority: d.priority ?? 'medium',
    status: d.status ?? 'open',
    reportedById: idMaps.users.get(oid(d.reportedBy)) ?? null,
    assignedToId: idMaps.users.get(oid(d.assignedTo)) ?? null,
    resolutionNotes: d.resolutionNotes ?? '',
    resolvedAt: date(d.resolvedAt),
    createdAt: date(d.createdAt) ?? new Date(),
    updatedAt: date(d.updatedAt) ?? new Date(),
  }));
  if (rows.length) await db.insert(schema.maintenanceTickets).values(rows);
  console.log(`maintenance_tickets: ${rows.length}`);
}

async function migrateInventory(mdb) {
  const docs = await mdb.collection('inventories').find({}).toArray();
  const rows = docs.map((d) => ({
    id: newId(),
    code: d.code,
    name: d.name,
    description: d.description,
    type: d.type,
    amount: num(d.amount),
    price: num(d.price),
  }));
  if (rows.length) await db.insert(schema.inventory).values(rows);
  console.log(`inventory: ${rows.length}`);
}

async function migrateShifts(mdb) {
  const docs = await mdb.collection('shifts').find({}).toArray();
  const rows = docs.map((d) => ({
    id: newId(),
    userId: idMaps.users.get(oid(d.userId)),
    date: date(d.date),
    startTime: d.startTime,
    endTime: d.endTime,
    department: d.department ?? 'Front Desk',
    notes: d.notes ?? '',
    createdAt: date(d.createdAt) ?? new Date(),
    updatedAt: date(d.updatedAt) ?? new Date(),
  }));
  if (rows.length) await db.insert(schema.shifts).values(rows);
  console.log(`shifts: ${rows.length}`);
}

async function migrateAnnouncements(mdb) {
  const docs = await mdb.collection('announcements').find({}).toArray();
  const rows = docs.map((d) => ({
    id: newId(),
    authorId: idMaps.users.get(oid(d.authorId)),
    title: d.title,
    content: d.content,
    pinned: d.pinned ?? false,
    createdAt: date(d.createdAt) ?? new Date(),
    updatedAt: date(d.updatedAt) ?? new Date(),
  }));
  if (rows.length) await db.insert(schema.announcements).values(rows);
  console.log(`announcements: ${rows.length}`);
}

async function migrateMessages(mdb) {
  const docs = await mdb.collection('messages').find({}).toArray();
  const rows = docs.map((d) => ({
    id: newId(),
    fromId: idMaps.users.get(oid(d.from)),
    channel: d.channel,
    content: d.content,
    createdAt: date(d.createdAt) ?? new Date(),
    updatedAt: date(d.updatedAt) ?? new Date(),
  }));
  if (rows.length) await db.insert(schema.messages).values(rows);
  console.log(`messages: ${rows.length}`);
}

async function migrateNotifications(mdb) {
  const docs = await mdb.collection('notifications').find({}).toArray();
  const rows = docs.map((d) => ({
    id: newId(),
    userId: idMaps.users.get(oid(d.userId)),
    type: d.type,
    title: d.title,
    message: d.message,
    link: d.link ?? null,
    read: d.read ?? false,
    createdAt: date(d.createdAt) ?? new Date(),
    updatedAt: date(d.updatedAt) ?? new Date(),
  }));
  if (rows.length) await db.insert(schema.notifications).values(rows);
  console.log(`notifications: ${rows.length}`);
}

// entityId is a stringified ObjectId with no `ref` in Mongo (untyped
// polymorphic pointer). Remap through the matching map when entityType
// tells us which collection it points to; otherwise keep the original
// string as-is (display-only field, per the approved plan).
const ENTITY_TYPE_TO_MAP = {
  reservation: 'reservations',
  guest: 'guests',
  room: 'rooms',
  user: 'users',
  invoice: 'invoices',
};

async function migrateActivityLogs(mdb) {
  const docs = await mdb.collection('activitylogs').find({}).toArray();
  const rows = docs.map((d) => {
    const mapName = ENTITY_TYPE_TO_MAP[d.entityType];
    const remapped = mapName ? idMaps[mapName]?.get(oid(d.entityId)) : undefined;
    return {
      id: newId(),
      userId: idMaps.users.get(oid(d.userId)) ?? null,
      action: d.action,
      description: d.description,
      entityType: d.entityType ?? null,
      entityId: remapped ?? oid(d.entityId),
      createdAt: date(d.createdAt) ?? new Date(),
      updatedAt: date(d.updatedAt) ?? new Date(),
    };
  });
  if (rows.length) await db.insert(schema.activityLogs).values(rows);
  console.log(`activity_logs: ${rows.length}`);
}

async function migrateErrorLogs(mdb) {
  const docs = await mdb.collection('errorlogs').find({}).toArray();
  const rows = docs.map((d) => ({
    id: newId(),
    statusCode: d.statusCode,
    message: d.message,
    timestamp: date(d.timestamp) ?? new Date(),
  }));
  if (rows.length) await db.insert(schema.errorLogs).values(rows);
  console.log(`error_logs: ${rows.length}`);
}

async function migrateRefreshTokens(mdb) {
  const docs = await mdb.collection('refreshtokens').find({}).toArray();
  const rows = docs
    .filter((d) => idMaps.users.has(oid(d.user)))
    .map((d) => ({
      id: newId(),
      userId: idMaps.users.get(oid(d.user)),
      token: d.token,
      expires: date(d.expires),
      createdAt: date(d.createdAt) ?? new Date(),
      updatedAt: date(d.updatedAt) ?? new Date(),
    }));
  if (rows.length) await db.insert(schema.refreshTokens).values(rows);
  console.log(`refresh_tokens: ${rows.length}`);
}

async function migrateHotelSettings(mdb) {
  const docs = await mdb.collection('hotelsettings').find({}).toArray();
  const rows = docs.map((d) => ({
    id: newId(),
    name: d.name ?? 'Hotel Admin',
    address: d.address ?? '',
    phone: d.phone ?? '',
    email: d.email ?? '',
    website: d.website ?? '',
    checkInTime: d.checkInTime ?? '14:00',
    checkOutTime: d.checkOutTime ?? '11:00',
    taxRate: num(d.taxRate ?? 0),
    currency: d.currency ?? 'USD',
    currencySymbol: d.currencySymbol ?? '$',
    bankName: d.bankName ?? 'Maybank',
    bankAccountName: d.bankAccountName ?? '',
    bankAccountNumber: d.bankAccountNumber ?? '',
  }));
  if (rows.length) await db.insert(schema.hotelSettings).values(rows);
  console.log(`hotel_settings: ${rows.length}`);
}

async function main() {
  await mongoose.connect(process.env.MONGO_URL, { serverSelectionTimeoutMS: 20000 });
  const mdb = mongoose.connection.db;
  console.log('Connected to Atlas (read-only for this script).');

  await truncateAndResetSequences();

  // Parents before children, per the FK graph.
  await migrateRoomDetails(mdb);
  await migrateUsers(mdb);
  await migrateGuests(mdb);
  const roomDocs = await migrateRooms(mdb);
  await migrateHousekeeping(mdb);
  await migrateReservations(mdb);
  await fixRoomCircularRefs(roomDocs);
  await migrateInvoices(mdb);
  await migrateFolios(mdb);
  await migrateMaintenanceTickets(mdb);
  await migrateInventory(mdb);
  await migrateShifts(mdb);
  await migrateAnnouncements(mdb);
  await migrateMessages(mdb);
  await migrateNotifications(mdb);
  await migrateActivityLogs(mdb);
  await migrateErrorLogs(mdb);
  await migrateRefreshTokens(mdb);
  await migrateHotelSettings(mdb);

  console.log('ETL complete.');
  await mongoose.disconnect();
  await closeDb();
}

main().catch(async (err) => {
  console.error('ETL failed:', err);
  await mongoose.disconnect().catch(() => {});
  await closeDb().catch(() => {});
  process.exit(1);
});
