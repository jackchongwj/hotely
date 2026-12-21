import 'dotenv/config';
import bcrypt from 'bcrypt';
import { eq, sql } from 'drizzle-orm';
import { getDb, closeDb } from './db/client.js';
import * as schema from './db/schema.js';
import { users, roomDetails, rooms, guests, reservations, housekeeping, inventory } from './db/schema.js';

const db = getDb();

// This TRUNCATEs every table — refuse to run against production without an
// explicit --force, since pointing it at the wrong DATABASE_URL wipes it.
if (process.env.NODE_ENV === 'production' && !process.argv.includes('--force')) {
  console.error('Refusing to run seed.js against NODE_ENV=production without --force. This TRUNCATEs all tables.');
  process.exit(1);
}

const d = (str) => new Date(str);

async function truncateAll() {
  const tableNames = Object.values(schema)
    .filter((t) => t && typeof t === 'object' && t[Symbol.for('drizzle:Name')])
    .map((t) => t[Symbol.for('drizzle:Name')]);
  await db.execute(sql.raw(`TRUNCATE TABLE ${tableNames.map((n) => `"${n}"`).join(', ')} RESTART IDENTITY CASCADE`));
  console.log('All tables cleared');
}

async function seed() {
  await truncateAll();

  // ── Users ───────────────────────────────────────────────────────────────────
  const hash = (pw) => bcrypt.hash(pw, 10);
  await db.insert(users).values([
    { fname: 'Admin', lname: 'User',  email: 'admin@hotely.com',  role: 'Administrator', password: await hash('Admin@123') },
    { fname: 'Jack',  lname: 'Chong', email: 'jack@hotely.com',   role: 'User',          password: await hash('Staff@123') },
  ]);
  console.log('Users seeded');

  // ── Room Types ──────────────────────────────────────────────────────────────
  const [standard, deluxe, suite, executive] = await db.insert(roomDetails).values([
    { name: 'Standard',  description: 'Cozy room with essential amenities.',          price: 99  },
    { name: 'Deluxe',    description: 'Spacious room with premium furnishings.',       price: 149 },
    { name: 'Suite',     description: 'Luxury suite with separate living area.',       price: 249 },
    { name: 'Executive', description: 'Top-floor executive room with panoramic view.', price: 349 },
  ]).returning();
  console.log('Room types seeded');

  // ── Rooms ───────────────────────────────────────────────────────────────────
  const roomDefs = [
    // Standard  101–105
    { roomNumber: 101, roomTypeId: standard.id,  roomStatus: 'Vacant'     },
    { roomNumber: 102, roomTypeId: standard.id,  roomStatus: 'Vacant'     },
    { roomNumber: 103, roomTypeId: standard.id,  roomStatus: 'Occupied'   },
    { roomNumber: 104, roomTypeId: standard.id,  roomStatus: 'Maintenance'},
    { roomNumber: 105, roomTypeId: standard.id,  roomStatus: 'Vacant'     },
    // Deluxe    201–205
    { roomNumber: 201, roomTypeId: deluxe.id,    roomStatus: 'Vacant'     },
    { roomNumber: 202, roomTypeId: deluxe.id,    roomStatus: 'Occupied'   },
    { roomNumber: 203, roomTypeId: deluxe.id,    roomStatus: 'Vacant'     },
    { roomNumber: 204, roomTypeId: deluxe.id,    roomStatus: 'Occupied'   },
    { roomNumber: 205, roomTypeId: deluxe.id,    roomStatus: 'Vacant'     },
    // Suite     301–303
    { roomNumber: 301, roomTypeId: suite.id,     roomStatus: 'Vacant'     },
    { roomNumber: 302, roomTypeId: suite.id,     roomStatus: 'Occupied'   },
    { roomNumber: 303, roomTypeId: suite.id,     roomStatus: 'Out Of Order'},
    // Executive 401–402
    { roomNumber: 401, roomTypeId: executive.id, roomStatus: 'Vacant'     },
    { roomNumber: 402, roomTypeId: executive.id, roomStatus: 'Vacant'     },
  ];
  const seededRooms = await db.insert(rooms).values(roomDefs).returning();
  const roomByNumber = Object.fromEntries(seededRooms.map(r => [r.roomNumber, r]));
  console.log('Rooms seeded');

  // ── Guests ──────────────────────────────────────────────────────────────────
  const guestData = [
    { customerId: 'C0001', firstName: 'James',    lastName: 'Carter',   phone: '+60112345001', email: 'james.carter@email.com',   identification: 'A12345671', dateOfBirth: d('1985-03-12'), nationality: 'Malaysia',    address: '12 Jalan Ampang, Kuala Lumpur' },
    { customerId: 'C0002', firstName: 'Priya',    lastName: 'Sharma',   phone: '+60112345002', email: 'priya.sharma@email.com',    identification: 'A12345672', dateOfBirth: d('1990-07-22'), nationality: 'India',       address: '45 Orchard Road, Singapore'   },
    { customerId: 'C0003', firstName: 'Wei',      lastName: 'Chen',     phone: '+60112345003', email: 'wei.chen@email.com',        identification: 'A12345673', dateOfBirth: d('1988-11-05'), nationality: 'China',      address: '88 Bukit Bintang, KL'         },
    { customerId: 'C0004', firstName: 'Sarah',    lastName: 'Johnson',  phone: '+60112345004', email: 'sarah.j@email.com',         identification: 'A12345674', dateOfBirth: d('1995-02-18'), nationality: 'Australia',   address: '10 Collins St, Melbourne'     },
    { customerId: 'C0005', firstName: 'Ahmad',    lastName: 'Razali',   phone: '+60112345005', email: 'ahmad.razali@email.com',    identification: 'A12345675', dateOfBirth: d('1982-09-30'), nationality: 'Malaysia',    address: '7 Jalan Pudu, KL'             },
    { customerId: 'C0006', firstName: 'Emily',    lastName: 'Wong',     phone: '+60112345006', email: 'emily.wong@email.com',      identification: 'A12345676', dateOfBirth: d('1993-06-14'), nationality: 'Singapore',  address: '23 Tanjong Pagar, Singapore'  },
    { customerId: 'C0007', firstName: 'David',    lastName: 'Müller',   phone: '+60112345007', email: 'david.muller@email.com',    identification: 'A12345677', dateOfBirth: d('1979-12-01'), nationality: 'Germany',       address: '5 Friedrichstrasse, Berlin'   },
    { customerId: 'C0008', firstName: 'Aisha',    lastName: 'Hassan',   phone: '+60112345008', email: 'aisha.hassan@email.com',    identification: 'A12345678', dateOfBirth: d('1997-04-25'), nationality: 'Malaysia',    address: '33 Jalan Tuanku Abdul Halt'   },
    { customerId: 'C0009', firstName: 'Michael',  lastName: 'Tan',      phone: '+60112345009', email: 'michael.tan@email.com',     identification: 'A12345679', dateOfBirth: d('1986-08-09'), nationality: 'Singapore',  address: '18 Raffles Place, Singapore'  },
    { customerId: 'C0010', firstName: 'Nurul',    lastName: 'Ain',      phone: '+60112345010', email: 'nurul.ain@email.com',       identification: 'A12345680', dateOfBirth: d('1991-01-17'), nationality: 'Malaysia',    address: '99 Jalan Ipoh, KL'            },
  ];
  const g = await db.insert(guests).values(guestData).returning();
  console.log('Guests seeded');

  // ── Reservations ────────────────────────────────────────────────────────────
  // Today = 2026-05-29
  const reservationData = [
    // Checked-out (past stays)
    { reservationId: 'R0001', customerId: g[0].id, numAdults: 2, numChildren: 0, arrivalDate: d('2026-05-10'), departureDate: d('2026-05-13'), daysOfStay: 3, roomTypeId: deluxe.id,    bookingChannel: 'Online',       checkedIn: true,  checkedOut: true,  cancelled: false, roomId: roomByNumber[202].id },
    { reservationId: 'R0002', customerId: g[1].id, numAdults: 1, numChildren: 0, arrivalDate: d('2026-05-15'), departureDate: d('2026-05-18'), daysOfStay: 3, roomTypeId: standard.id,  bookingChannel: 'Walk-in',      checkedIn: true,  checkedOut: true,  cancelled: false, roomId: roomByNumber[103].id },
    { reservationId: 'R0003', customerId: g[2].id, numAdults: 2, numChildren: 1, arrivalDate: d('2026-05-18'), departureDate: d('2026-05-22'), daysOfStay: 4, roomTypeId: suite.id,     bookingChannel: 'Travel Agent', checkedIn: true,  checkedOut: true,  cancelled: false, roomId: roomByNumber[301].id },
    { reservationId: 'R0004', customerId: g[3].id, numAdults: 2, numChildren: 0, arrivalDate: d('2026-05-20'), departureDate: d('2026-05-23'), daysOfStay: 3, roomTypeId: executive.id, bookingChannel: 'Phone',        checkedIn: true,  checkedOut: true,  cancelled: false, roomId: roomByNumber[401].id },
    { reservationId: 'R0005', customerId: g[4].id, numAdults: 1, numChildren: 0, arrivalDate: d('2026-05-22'), departureDate: d('2026-05-25'), daysOfStay: 3, roomTypeId: standard.id,  bookingChannel: 'Online',       checkedIn: true,  checkedOut: true,  cancelled: false, roomId: roomByNumber[101].id },
    // Currently checked-in
    { reservationId: 'R0006', customerId: g[5].id, numAdults: 2, numChildren: 0, arrivalDate: d('2026-05-27'), departureDate: d('2026-05-31'), daysOfStay: 4, roomTypeId: deluxe.id,    bookingChannel: 'Online',       checkedIn: true,  checkedOut: false, cancelled: false, roomId: roomByNumber[204].id },
    { reservationId: 'R0007', customerId: g[6].id, numAdults: 1, numChildren: 0, arrivalDate: d('2026-05-28'), departureDate: d('2026-06-01'), daysOfStay: 4, roomTypeId: suite.id,     bookingChannel: 'Phone',        checkedIn: true,  checkedOut: false, cancelled: false, roomId: roomByNumber[302].id },
    { reservationId: 'R0008', customerId: g[7].id, numAdults: 2, numChildren: 2, arrivalDate: d('2026-05-26'), departureDate: d('2026-05-30'), daysOfStay: 4, roomTypeId: standard.id,  bookingChannel: 'Travel Agent', checkedIn: true,  checkedOut: false, cancelled: false, roomId: roomByNumber[103].id },
    // Arriving today
    { reservationId: 'R0009', customerId: g[8].id, numAdults: 2, numChildren: 0, arrivalDate: d('2026-05-29'), departureDate: d('2026-06-02'), daysOfStay: 4, roomTypeId: deluxe.id,    bookingChannel: 'Online',       checkedIn: false, checkedOut: false, cancelled: false },
    // Upcoming confirmed
    { reservationId: 'R0010', customerId: g[9].id, numAdults: 1, numChildren: 0, arrivalDate: d('2026-05-31'), departureDate: d('2026-06-03'), daysOfStay: 3, roomTypeId: standard.id,  bookingChannel: 'Walk-in',      checkedIn: false, checkedOut: false, cancelled: false },
    { reservationId: 'R0011', customerId: g[0].id, numAdults: 2, numChildren: 1, arrivalDate: d('2026-06-02'), departureDate: d('2026-06-07'), daysOfStay: 5, roomTypeId: suite.id,     bookingChannel: 'Online',       checkedIn: false, checkedOut: false, cancelled: false },
    { reservationId: 'R0012', customerId: g[1].id, numAdults: 2, numChildren: 0, arrivalDate: d('2026-06-05'), departureDate: d('2026-06-08'), daysOfStay: 3, roomTypeId: executive.id, bookingChannel: 'Phone',        checkedIn: false, checkedOut: false, cancelled: false },
    { reservationId: 'R0013', customerId: g[2].id, numAdults: 1, numChildren: 0, arrivalDate: d('2026-06-10'), departureDate: d('2026-06-12'), daysOfStay: 2, roomTypeId: standard.id,  bookingChannel: 'Online',       checkedIn: false, checkedOut: false, cancelled: false },
    // Cancelled
    { reservationId: 'R0014', customerId: g[3].id, numAdults: 2, numChildren: 0, arrivalDate: d('2026-05-25'), departureDate: d('2026-05-28'), daysOfStay: 3, roomTypeId: deluxe.id,    bookingChannel: 'Online',       checkedIn: false, checkedOut: false, cancelled: true  },
    { reservationId: 'R0015', customerId: g[4].id, numAdults: 1, numChildren: 0, arrivalDate: d('2026-06-01'), departureDate: d('2026-06-03'), daysOfStay: 2, roomTypeId: standard.id,  bookingChannel: 'Walk-in',      checkedIn: false, checkedOut: false, cancelled: true  },
  ];
  const seededReservations = await db.insert(reservations).values(reservationData).returning();
  console.log('Reservations seeded');

  // ── Update occupied rooms with currentReservation ───────────────────────────
  const checkedInReservations = seededReservations.filter(r => r.checkedIn && !r.checkedOut);
  for (const res of checkedInReservations) {
    if (res.roomId) {
      await db.update(rooms).set({ currentReservationId: res.id, roomStatus: 'Occupied' }).where(eq(rooms.id, res.roomId));
    }
  }

  // ── Housekeeping Tasks ──────────────────────────────────────────────────────
  await db.insert(housekeeping).values([
    { type: 'Cleaning',     description: 'Full room cleaning after checkout.',         status: 'Pending',     priority: 'High',   roomId: roomByNumber[101].id, dueDate: d('2026-05-29') },
    { type: 'Cleaning',     description: 'Daily turndown service.',                    status: 'In Progress', priority: 'Medium', roomId: roomByNumber[202].id, dueDate: d('2026-05-29') },
    { type: 'Maintenance',  description: 'Fix air conditioning unit.',                 status: 'Pending',     priority: 'High',   roomId: roomByNumber[104].id, dueDate: d('2026-05-29') },
    { type: 'Inspection',   description: 'Pre-arrival room inspection.',               status: 'Pending',     priority: 'Medium', roomId: roomByNumber[201].id, dueDate: d('2026-05-30') },
    { type: 'Cleaning',     description: 'Deep clean after extended stay.',            status: 'Completed',   priority: 'High',   roomId: roomByNumber[302].id, dueDate: d('2026-05-28'), completedDate: d('2026-05-28') },
    { type: 'Maintenance',  description: 'Replace shower head.',                       status: 'Completed',   priority: 'Low',    roomId: roomByNumber[303].id, dueDate: d('2026-05-27'), completedDate: d('2026-05-27') },
    { type: 'Restocking',   description: 'Replenish minibar and toiletries.',          status: 'In Progress', priority: 'Low',    roomId: roomByNumber[401].id, dueDate: d('2026-05-29') },
    { type: 'Cleaning',     description: 'Window and curtain cleaning.',               status: 'Pending',     priority: 'Low',    roomId: roomByNumber[301].id, dueDate: d('2026-05-31') },
  ]);
  console.log('Housekeeping tasks seeded');

  // ── Inventory ───────────────────────────────────────────────────────────────
  await db.insert(inventory).values([
    { code: 'LIN-001', name: 'Bath Towel (White)',      description: 'Large white bath towels.',          type: 'Linens',            amount: 120, price: 8.50  },
    { code: 'LIN-002', name: 'Hand Towel (White)',      description: 'Medium white hand towels.',         type: 'Linens',            amount: 85,  price: 5.00  },
    { code: 'LIN-003', name: 'Bed Sheet (King)',        description: 'King size cotton bed sheets.',      type: 'Linens',            amount: 60,  price: 25.00 },
    { code: 'LIN-004', name: 'Pillow Case',             description: 'Standard pillow cases.',            type: 'Linens',            amount: 150, price: 4.50  },
    { code: 'TOI-001', name: 'Shampoo (50ml)',          description: 'Hotel branded shampoo bottles.',    type: 'Toiletries',        amount: 28,  price: 1.20  },
    { code: 'TOI-002', name: 'Conditioner (50ml)',      description: 'Hotel branded conditioner.',        type: 'Toiletries',        amount: 25,  price: 1.20  },
    { code: 'TOI-003', name: 'Soap Bar (30g)',          description: 'Individually wrapped soap bars.',   type: 'Toiletries',        amount: 200, price: 0.80  },
    { code: 'TOI-004', name: 'Body Lotion (50ml)',      description: 'Moisturising body lotion.',         type: 'Toiletries',        amount: 8,   price: 1.50  },
    { code: 'CLN-001', name: 'All-Purpose Cleaner',     description: 'Multi-surface cleaning spray.',     type: 'Cleaning Supplies', amount: 18,  price: 6.00  },
    { code: 'CLN-002', name: 'Disinfectant Wipes',      description: 'Antibacterial surface wipes.',      type: 'Cleaning Supplies', amount: 40,  price: 4.00  },
    { code: 'MBA-001', name: 'Mineral Water (500ml)',   description: 'Complimentary bottled water.',      type: 'Minibar',           amount: 90,  price: 2.50  },
    { code: 'MBA-002', name: 'Cola Can (330ml)',        description: 'Assorted soft drinks.',             type: 'Minibar',           amount: 6,   price: 3.00  },
  ]);
  console.log('Inventory seeded');

  // Prime sequences one past the highest business-key used above, so the
  // next app-created customer/reservation doesn't collide with seed data.
  await db.execute(sql`ALTER SEQUENCE customer_id_seq RESTART WITH 11`);
  await db.execute(sql`ALTER SEQUENCE reservation_id_seq RESTART WITH 16`);
  await db.execute(sql`ALTER SEQUENCE invoice_id_seq RESTART WITH 1`);
  await db.execute(sql`ALTER SEQUENCE maintenance_ticket_id_seq RESTART WITH 1`);

  console.log('\n✓ Seed complete.');
  console.log('  Admin login : admin@hotely.com  / Admin@123');
  console.log('  Staff login : jack@hotely.com   / Staff@123');
  await closeDb();
}

seed().catch((err) => { console.error(err); process.exit(1); });
