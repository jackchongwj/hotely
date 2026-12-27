import 'dotenv/config';
import bcrypt from 'bcrypt';
import { eq, sql } from 'drizzle-orm';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getDb, closeDb } from './db/client.js';
import * as schema from './db/schema.js';

const db = getDb();

// This TRUNCATEs every table except hotel_settings — refuse to run against
// production without an explicit --force, since pointing it at the wrong
// DATABASE_URL wipes it.
if (process.env.NODE_ENV === 'production' && !process.argv.includes('--force')) {
  console.error('Refusing to run seed.js against NODE_ENV=production without --force. This TRUNCATEs all tables.');
  process.exit(1);
}

// Every date is relative to the day the seed runs, so "today", "overdue" and
// "arriving tomorrow" mean the same thing whenever it is reseeded.
const today = new Date();
today.setUTCHours(0, 0, 0, 0);
const day = (offset, hour = 0) => new Date(today.getTime() + offset * 86400000 + hour * 3600000);

const KEEP = ['hotel_settings'];

async function truncateAll() {
  const tableNames = Object.values(schema)
    .filter((t) => t && typeof t === 'object' && t[Symbol.for('drizzle:Name')])
    .map((t) => t[Symbol.for('drizzle:Name')])
    .filter((n) => !KEEP.includes(n));
  await db.execute(sql.raw(`TRUNCATE TABLE ${tableNames.map((n) => `"${n}"`).join(', ')} RESTART IDENTITY CASCADE`));
  console.log('Tables cleared (hotel_settings kept)');
}

const money = (n) => +n.toFixed(2);

async function seed() {
  await truncateAll();

  // ── Hotel settings (kept; created only if missing) ─────────────────────────
  let [settings] = await db.select().from(schema.hotelSettings).limit(1);
  if (!settings) {
    [settings] = await db.insert(schema.hotelSettings).values({ name: 'HOTELY', currency: 'MYR', currencySymbol: 'RM' }).returning();
  }
  const taxRate = settings.taxRate ?? 0;

  // ── Users: two administrators, three staff ──────────────────────────────────
  const hash = (pw) => bcrypt.hash(pw, 10);
  const adminPw = await hash('Admin@123');
  const staffPw = await hash('Staff@123');
  const [admin, jack, maya, raj, sofia] = await db.insert(schema.users).values([
    { fname: 'Admin', lname: 'User',  email: 'admin@hotely.com', role: 'Administrator', password: adminPw },
    { fname: 'Jack',  lname: 'Chong', email: 'jack@hotely.com',  role: 'User',          password: staffPw },
    { fname: 'Maya',  lname: 'Lim',   email: 'maya@hotely.com',  role: 'User',          password: staffPw },
    { fname: 'Raj',   lname: 'Kumar', email: 'raj@hotely.com',   role: 'User',          password: staffPw },
    { fname: 'Sofia', lname: 'Ng',    email: 'sofia@hotely.com', role: 'Administrator', password: adminPw },
  ]).returning();
  console.log('Users seeded');

  // ── Room types and rooms ────────────────────────────────────────────────────
  const [standard, deluxe, suite, executive] = await db.insert(schema.roomDetails).values([
    { name: 'Standard',  description: 'Cozy room with essential amenities.',          price: 99  },
    { name: 'Deluxe',    description: 'Spacious room with premium furnishings.',       price: 149 },
    { name: 'Suite',     description: 'Luxury suite with separate living area.',       price: 249 },
    { name: 'Executive', description: 'Top-floor executive room with panoramic view.', price: 349 },
  ]).returning();
  const type = { standard, deluxe, suite, executive };

  // Room status is set from the reservations below, so it always agrees with them.
  const roomPlan = [
    [101, standard], [102, standard], [103, standard], [104, standard], [105, standard],
    [201, deluxe], [202, deluxe], [203, deluxe], [204, deluxe], [205, deluxe],
    [301, suite], [302, suite], [303, suite],
    [401, executive], [402, executive],
  ];
  const seededRooms = await db.insert(schema.rooms).values(roomPlan.map(([roomNumber, t]) => ({ roomNumber, roomTypeId: t.id, roomStatus: 'Vacant' }))).returning();
  const room = Object.fromEntries(seededRooms.map((r) => [r.roomNumber, r]));
  console.log('Room types and rooms seeded');

  // ── Guests: many countries, a duplicate pair, a deleted guest ───────────────
  const guestRows = [
    ['James', 'Carter', 'Malaysia'], ['Priya', 'Sharma', 'India'], ['Wei', 'Chen', 'China'], ['Sarah', 'Johnson', 'Australia'],
    ['Ahmad', 'Razali', 'Malaysia'], ['Emily', 'Wong', 'Singapore'], ['David', 'Müller', 'Germany'], ['Aisha', 'Hassan', 'Malaysia'],
    ['Michael', 'Tan', 'Singapore'], ['Nurul', 'Ain', 'Malaysia'], ['Hiroshi', 'Tanaka', 'Japan'], ['Olivia', 'Brown', 'United Kingdom'],
    ['Lucas', 'Martin', 'France'], ['Fatima', 'Al-Sayed', 'United Arab Emirates'], ['Kim', 'Soo-jin', 'South Korea'],
    ['Carlos', 'Mendes', 'Brazil'], ['Anna', 'Kowalski', 'Poland'], ['Tom', 'Nguyen', 'Vietnam'], ['Grace', 'Okafor', 'Nigeria'],
    ['Noah', 'Williams', 'United States'], ['James', 'Carter', 'Malaysia'], ['Mei', 'Ling', 'Singapore'],
  ];
  const guestData = guestRows.map(([firstName, lastName, nationality], i) => ({
    customerId: `C${String(i + 1).padStart(4, '0')}`,
    firstName, lastName, nationality,
    phone: `+6011234${String(5001 + i)}`,
    email: `${firstName}.${lastName}${i + 1}@email.com`.toLowerCase().replace(/[^a-z0-9.@]/g, ''),
    identification: i === 21 ? 'A12345672' : `A${12345671 + i}`, // C0022 reuses Priya Sharma's ID (duplicate scenario)
    dateOfBirth: new Date(Date.UTC(1975 + (i * 3) % 25, i % 12, 1 + (i * 7) % 27)),
    address: `${10 + i} Jalan Contoh, ${nationality}`,
    notes: i === 6 ? 'Prefers a quiet room away from the lift.' : '',
    isDeleted: i === 20, // C0021 is a second "James Carter" who has been deleted
  }));
  const g = await db.insert(schema.guests).values(guestData).returning();
  console.log('Guests seeded');

  // Two guests have uploaded identity documents (real tiny files so the links open).
  const uploadsDir = fileURLToPath(new URL('./uploads/', import.meta.url));
  mkdirSync(uploadsDir, { recursive: true });
  const docs = [[0, 'seed-passport-C0001.pdf', 'passport.pdf'], [6, 'seed-licence-C0007.pdf', 'driving-licence.pdf'], [6, 'seed-booking-C0007.pdf', 'booking-confirmation.pdf']];
  for (const [, filename] of docs) writeFileSync(`${uploadsDir}${filename}`, '%PDF-1.1\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
  await db.insert(schema.guestDocuments).values(docs.map(([i, filename, originalName]) => ({ guestId: g[i].id, filename, originalName })));

  // ── Reservations ────────────────────────────────────────────────────────────
  // status: out = checked out, in = checked in, ok = confirmed, x = cancelled, ns = no-show
  const plan = [
    // Past, checked out
    ['out', 0,  'deluxe',    -14, -11, 202, { adults: 2, channel: 'Online' }],
    ['out', 1,  'standard',  -12,  -9, 101, { adults: 1, channel: 'Walk-in' }],
    ['out', 2,  'suite',     -10,  -6, 301, { adults: 2, children: 1, channel: 'Travel Agent' }],
    ['out', 3,  'executive',  -9,  -6, 401, { adults: 2, channel: 'Phone' }],
    ['out', 4,  'standard',   -7,  -5, 102, { adults: 1, channel: 'Online' }],
    ['out', 10, 'deluxe',     -5,  -3, 203, { adults: 2, channel: 'Online' }],
    ['out', 11, 'standard',   -4,  -2, 105, { adults: 1, channel: 'Walk-in' }],
    // In house now
    ['in',  5,  'deluxe',     -2,   2, 204, { adults: 2, channel: 'Online', early: true }],
    ['in',  6,  'suite',      -1,   3, 302, { adults: 1, channel: 'Phone', late: true }],
    ['in',  7,  'standard',   -3,   0, 103, { adults: 2, children: 2, channel: 'Travel Agent' }], // leaves today
    ['in',  12, 'executive',  -2,  -1, 402, { adults: 1, channel: 'Online' }],                      // overdue: should have left yesterday
    ['in',  13, 'deluxe',      0,   2, 201, { adults: 2, channel: 'Walk-in' }],                      // arrived and checked in today
    // Arriving today
    ['ok',  8,  'deluxe',      0,   4, null, { adults: 2, channel: 'Online' }],
    ['ok',  9,  'standard',    0,   2, null, { adults: 1, channel: 'Phone', early: true }],
    ['ok',  14, 'suite',       0,   3, null, { adults: 2, children: 1, channel: 'Online' }],
    // Should have arrived yesterday
    ['ok',  15, 'standard',   -1,   2, null, { adults: 1, channel: 'Online' }],
    // Upcoming
    ['ok',  0,  'suite',       1,   3, 301, { adults: 2, channel: 'Online' }],
    ['ok',  1,  'standard',    2,   5, null, { adults: 1, channel: 'Online' }],
    ['ok',  16, 'deluxe',      3,   7, 205, { adults: 2, channel: 'Travel Agent' }],
    ['ok',  2,  'executive',  10,  13, 401, { adults: 2, channel: 'Phone' }],    // with the next one,
    ['ok',  3,  'executive',  10,  13, null, { adults: 1, channel: 'Online' }],  // fills both executive rooms
    ['ok',  17, 'standard',   21,  28, null, { adults: 2, channel: 'Online' }],  // long stay
    ['ok',  4,  'deluxe',     30,  33, null, { adults: 2, channel: 'Phone' }],
    // Cancelled and no-show
    ['x',   5,  'standard',    4,   6, null, { adults: 2, channel: 'Online' }],
    ['x',   6,  'deluxe',     -6,  -4, null, { adults: 2, channel: 'Online' }],
    ['ns',  18, 'standard',   -3,  -1, null, { adults: 1, channel: 'Phone' }],
  ];
  const reservationRows = plan.map(([status, gi, t, arr, dep, roomNo, o], i) => ({
    reservationId: `R${String(i + 1).padStart(4, '0')}`,
    customerId: g[gi].id,
    numAdults: o.adults, numChildren: o.children ?? 0,
    arrivalDate: day(arr), departureDate: day(dep), daysOfStay: dep - arr,
    roomTypeId: type[t].id,
    bookingChannel: o.channel,
    checkedIn: status === 'in' || status === 'out',
    checkedOut: status === 'out',
    cancelled: status === 'x' || status === 'ns',
    noShow: status === 'ns',
    earlyCheckIn: !!o.early, lateCheckOut: !!o.late,
    roomId: roomNo ? room[roomNo].id : null,
    createdAt: day(Math.min(arr, 0) - 5), modifiedAt: day(Math.min(arr, 0) - 5),
  }));
  const R = await db.insert(schema.reservations).values(reservationRows).returning();
  const reservation = Object.fromEntries(R.map((r) => [r.reservationId, r]));
  console.log('Reservations seeded');

  // Room status follows the reservations: in-house rooms are Occupied, plus two unavailable rooms.
  for (const r of R.filter((x) => x.checkedIn && !x.checkedOut)) {
    await db.update(schema.rooms).set({ roomStatus: 'Occupied', currentReservationId: r.id }).where(eq(schema.rooms.id, r.roomId));
  }
  await db.update(schema.rooms).set({ roomStatus: 'Maintenance' }).where(eq(schema.rooms.id, room[104].id));
  await db.update(schema.rooms).set({ roomStatus: 'Out Of Order' }).where(eq(schema.rooms.id, room[303].id));

  // ── Folio charges ───────────────────────────────────────────────────────────
  const folioPlan = {
    R0001: [['Minibar', 'Minibar — 2 drinks', 12]],
    R0003: [['Spa', 'Couples massage', 120], ['Room Service', 'Dinner for two', 45.5]],
    R0008: [['Minibar', 'Minibar — snacks', 18], ['Laundry', 'Laundry — 4 items', 22], ['Parking', 'Parking — 2 nights', 10]],
    R0009: [['Room Service', 'Breakfast in room', 64], ['Phone', 'International call', 5]],
  };
  const folioRows = Object.entries(folioPlan).flatMap(([code, items]) =>
    items.map(([category, description, amount]) => ({ reservationId: reservation[code].id, category, description, amount, addedById: jack.id })));
  await db.insert(schema.folios).values(folioRows);

  // ── Invoices: draft, sent, partial, paid and void, with payments ────────────
  let invoiceCount = 0;
  const price = (code) => type[plan[+code.slice(1) - 1][2]].price;
  const makeInvoice = async (code, status, payments = [], extra = {}) => {
    const r = reservation[code];
    const items = [{ description: `${Object.values(type).find((t) => t.id === r.roomTypeId).name} × ${r.daysOfStay} night${r.daysOfStay !== 1 ? 's' : ''}`, quantity: r.daysOfStay, unitPrice: price(code), total: money(price(code) * r.daysOfStay) }];
    for (const [category, description, amount] of folioPlan[code] ?? []) items.push({ description: `${category}: ${description}`, quantity: 1, unitPrice: amount, total: money(amount) });
    const subtotal = money(items.reduce((s, i) => s + i.total, 0));
    const taxAmount = money(subtotal * taxRate / 100);
    const total = money(subtotal + taxAmount);
    const amountPaid = money(payments.reduce((s, p) => s + p.amount, 0));
    const [inv] = await db.insert(schema.invoices).values({
      invoiceNumber: `INV-${String(++invoiceCount).padStart(4, '0')}`,
      reservationId: r.id, guestId: r.customerId, subtotal, taxRate, taxAmount, total, status,
      amountPaid, balance: money(total - amountPaid), dueDate: r.departureDate,
      createdAt: r.departureDate, ...extra,
    }).returning();
    await db.insert(schema.invoiceLineItems).values(items.map((it, position) => ({ ...it, invoiceId: inv.id, position })));
    if (payments.length) await db.insert(schema.invoicePayments).values(payments.map((p) => ({ ...p, invoiceId: inv.id, recordedById: jack.id })));
    return { inv, total };
  };
  const full = (code) => {
    const nights = reservation[code].daysOfStay;
    const sub = price(code) * nights + (folioPlan[code] ?? []).reduce((s, f) => s + f[2], 0);
    return money(sub + sub * taxRate / 100);
  };
  const invoice = {};
  invoice.R0001 = (await makeInvoice('R0001', 'paid', [
    { method: 'cash', amount: 300, reference: '', paidAt: day(-12) },
    { method: 'card', amount: money(full('R0001') - 300), reference: 'VISA-4421', paidAt: day(-11) },
  ])).inv;
  invoice.R0002 = (await makeInvoice('R0002', 'paid', [{ method: 'ewallet', amount: full('R0002'), reference: 'TNG-88120', paidAt: day(-9) }])).inv;
  invoice.R0003 = (await makeInvoice('R0003', 'partial', [{ method: 'bank_transfer', amount: 400, reference: 'TRF-20931', paidAt: day(-6) }])).inv;
  invoice.R0004 = (await makeInvoice('R0004', 'void')).inv;
  invoice.R0005 = (await makeInvoice('R0005', 'sent', [], { sentAt: day(-5) })).inv;
  invoice.R0007 = (await makeInvoice('R0007', 'draft')).inv;
  invoice.R0008 = (await makeInvoice('R0008', 'draft')).inv;
  console.log('Folios and invoices seeded');

  // ── Housekeeping: every status and priority, overdue, due today, due later ──
  const hk = (type, description, status, priority, roomNo, due, extra = {}) => ({
    type, description, status, priority, roomId: room[roomNo].id, dueDate: day(due),
    createdDate: day(Math.min(due, 0) - 1), category: type === 'Maintenance' ? 'Maintenance' : 'Housekeeping',
    completedDate: status === 'Completed' ? day(Math.min(due, 0)) : null, ...extra,
  });
  await db.insert(schema.housekeeping).values([
    hk('Cleaning',    'Full room cleaning after checkout.',    'Pending',     'High',   101, 0,  { assignedToId: maya.id }),
    hk('Cleaning',    'Post-checkout cleaning — room 203.',    'Pending',     'High',   203, 0,  { assignedToId: maya.id }),
    hk('Cleaning',    'Daily turndown service.',               'In Progress', 'Medium', 204, 0,  { assignedToId: maya.id }),
    hk('Cleaning',    'Overdue: deep clean after long stay.',  'Pending',     'High',   105, -1),
    hk('Cleaning',    'Overdue: refresh bed linen.',           'In Progress', 'Medium', 102, -1, { assignedToId: raj.id }),
    hk('Maintenance', 'Fix air conditioning unit.',            'In Progress', 'High',   104, 0,  { assignedToId: raj.id }),
    hk('Maintenance', 'Replace bathroom pipe.',                'Pending',     'High',   303, 1),
    hk('Maintenance', 'Replace shower head.',                  'Completed',   'Low',    202, -3, { assignedToId: raj.id }),
    hk('Inspection',  'Pre-arrival room inspection.',          'Pending',     'Medium', 205, 1,  { assignedToId: jack.id }),
    hk('Inspection',  'Fire-safety check, third floor.',       'Pending',     'Low',    301, 5),
    hk('Restocking',  'Replenish minibar and toiletries.',     'In Progress', 'Low',    401, 0,  { assignedToId: maya.id }),
    hk('Restocking',  'Restock towels after checkout.',        'Completed',   'Medium', 301, -5, { assignedToId: maya.id }),
    hk('Cleaning',    'Deep clean after extended stay.',       'Completed',   'High',   302, -2, { assignedToId: maya.id }),
    hk('Cleaning',    'Window and curtain cleaning.',          'Pending',     'Low',    201, 4),
  ]);
  console.log('Housekeeping tasks seeded');

  // ── Maintenance tickets: every status, priority and category ────────────────
  const ticket = (n, roomNo, title, category, priority, status, extra = {}) => ({
    ticketNumber: `MT-${String(n).padStart(4, '0')}`, roomId: roomNo ? room[roomNo].id : null, title, category, priority, status,
    description: `${title}. Reported by staff.`, reportedById: jack.id,
    createdAt: day(-(10 - n)), resolvedAt: status === 'resolved' || status === 'closed' ? day(-(8 - n)) : null,
    resolutionNotes: status === 'resolved' || status === 'closed' ? 'Repaired and tested.' : '', ...extra,
  });
  const tickets = [
    ticket(1, 104, 'Air conditioning not cooling', 'hvac', 'high', 'in_progress', { assignedToId: raj.id }),
    ticket(2, 303, 'Burst pipe in bathroom', 'plumbing', 'urgent', 'open'),
    ticket(3, 202, 'Shower head loose', 'plumbing', 'low', 'resolved', { assignedToId: raj.id }),
    ticket(4, 204, 'Bedside lamp flickers', 'electrical', 'medium', 'open'),
    ticket(5, 301, 'Wardrobe door off its hinge', 'furniture', 'low', 'closed', { assignedToId: raj.id }),
    ticket(6, 401, 'Minibar fridge too warm', 'appliance', 'medium', 'in_progress', { assignedToId: raj.id }),
    ticket(7, 105, 'Stained carpet', 'cleaning', 'medium', 'resolved', { assignedToId: maya.id }),
    ticket(8, null, 'Lobby door closer slams', 'other', 'high', 'open'),
    ticket(9, 203, 'TV remote missing', 'appliance', 'low', 'open'),
    ticket(10, 302, 'Balcony light not working', 'electrical', 'urgent', 'in_progress', { assignedToId: raj.id }),
  ];
  await db.insert(schema.maintenanceTickets).values(tickets);
  console.log('Maintenance tickets seeded');

  // ── Inventory: out of stock, critical (<=10), low (<=30) and in stock ───────
  const stock = [
    ['LIN-001', 'Bath Towel (White)', 'Linens', 120, 8.5], ['LIN-002', 'Hand Towel (White)', 'Linens', 85, 5], ['LIN-003', 'Bed Sheet (King)', 'Linens', 60, 25],
    ['LIN-004', 'Pillow Case', 'Linens', 150, 4.5], ['LIN-005', 'Duvet Cover', 'Linens', 14, 32], ['LIN-006', 'Bathrobe', 'Linens', 0, 28],
    ['TOI-001', 'Shampoo (50ml)', 'Toiletries', 28, 1.2], ['TOI-002', 'Conditioner (50ml)', 'Toiletries', 25, 1.2], ['TOI-003', 'Soap Bar (30g)', 'Toiletries', 200, 0.8],
    ['TOI-004', 'Body Lotion (50ml)', 'Toiletries', 8, 1.5], ['TOI-005', 'Toothbrush Kit', 'Toiletries', 30, 0.9], ['TOI-006', 'Shower Cap', 'Toiletries', 31, 0.3],
    ['CLN-001', 'All-Purpose Cleaner', 'Cleaning Supplies', 18, 6], ['CLN-002', 'Disinfectant Wipes', 'Cleaning Supplies', 40, 4], ['CLN-003', 'Glass Cleaner', 'Cleaning Supplies', 10, 5.5],
    ['MBA-001', 'Mineral Water (500ml)', 'Minibar', 90, 2.5], ['MBA-002', 'Cola Can (330ml)', 'Minibar', 6, 3], ['MBA-003', 'Chocolate Bar', 'Minibar', 45, 2.8],
    ['MBA-004', 'Mixed Nuts', 'Minibar', 22, 3.5], ['MBA-005', 'Orange Juice (250ml)', 'Minibar', 0, 3.2],
  ];
  await db.insert(schema.inventory).values(stock.map(([code, name, type, amount, price]) => ({ code, name, description: `${name} for guest rooms.`, type, amount, price })));
  const stockRows = await db.select().from(schema.inventory);
  const item = Object.fromEntries(stockRows.map((i) => [i.code, i]));
  const move = (code, kind, quantity, reason, user, at) => ({
    inventoryId: item[code].id, kind, quantity, balanceAfter: item[code].amount, reason, userId: user.id, createdAt: day(at),
  });
  await db.insert(schema.inventoryMovements).values([
    move('LIN-001', 'received', 60, 'Supplier delivery #4821', maya, -9),
    move('LIN-001', 'used', -24, 'Weekly turnover', maya, -6),
    move('TOI-004', 'used', -12, 'Restocked rooms 201-205', maya, -3),
    move('MBA-002', 'used', -18, 'Minibar refills', raj, -2),
    move('MBA-002', 'received', 24, 'Supplier delivery #4833', jack, -1),
    move('LIN-006', 'adjusted', -8, 'Quantity edited on the item', jack, -4),
  ]);

  // An applied count that found a shortfall, and an open count waiting for an administrator.
  const [applied, open] = await db.insert(schema.stockCounts).values([
    { note: 'Month-end count', status: 'applied', countedById: maya.id, appliedById: admin.id, appliedAt: day(-6, 11), createdAt: day(-7, 16) },
    { note: 'Weekly spot check', status: 'open', countedById: jack.id, createdAt: day(-1, 17) },
  ]).returning();
  const line = (count, code, counted, expected = item[code].amount) => ({ countId: count.id, inventoryId: item[code].id, expected, counted, unitPrice: item[code].price });
  await db.insert(schema.stockCountLines).values([
    line(applied, 'LIN-001', 112, 118), line(applied, 'LIN-002', 85, 85), line(applied, 'TOI-003', 195, 200),
    line(open, 'LIN-001', 118), line(open, 'LIN-003', 54, 60), line(open, 'TOI-001', 28), line(open, 'MBA-001', 96, 90), line(open, 'CLN-001', 15, 18),
  ]);
  console.log('Inventory seeded');

  // ── Shifts for the last 3 and next 6 days, incl. a night shift ──────────────
  const staffRota = [[jack, 'Front Desk', '07:00', '15:00'], [maya, 'Housekeeping', '08:00', '16:00'], [raj, 'Maintenance', '09:00', '17:00'], [sofia, 'Management', '09:00', '18:00'], [jack, 'Front Desk', '22:00', '06:00']];
  const shiftRows = [];
  for (let off = -3; off <= 6; off++) {
    staffRota.forEach(([u, department, startTime, endTime], i) => {
      if ((off + i) % 3 === 2 && i !== 4) return; // days off
      if (i === 4 && off % 2) return;             // night shift every other day
      shiftRows.push({ userId: u.id, date: day(off), startTime, endTime, department, notes: i === 4 ? 'Night audit' : '' });
    });
  }
  await db.insert(schema.shifts).values(shiftRows);

  // ── Announcements, chat, notifications ──────────────────────────────────────
  await db.insert(schema.announcements).values([
    { authorId: admin.id, title: 'Fire drill on Friday', content: 'All staff assemble at the car park at 10:00. Guests will be informed at check-in.', pinned: true, createdAt: day(-2) },
    { authorId: sofia.id, title: 'New check-out process', content: 'Please confirm the invoice balance with the guest before marking a stay as checked out.', pinned: false, createdAt: day(-4) },
    { authorId: jack.id, title: 'Lost property box', content: 'Items found in rooms are kept behind the front desk for 30 days.', pinned: false, createdAt: day(-7) },
    { authorId: admin.id, title: 'Holiday rota published', content: 'The rota for next month is on the Shift Schedule page.', pinned: false, createdAt: day(-1) },
  ]);
  const dm = (a, b) => `dm_${[a.id, b.id].sort().join('_')}`;
  await db.insert(schema.messages).values([
    { fromId: admin.id, channel: 'all', content: 'Good morning all — three arrivals before noon today.', createdAt: day(0, 1) },
    { fromId: jack.id, channel: 'all', content: 'Room 104 is still out for air-con repair.', createdAt: day(0, 2) },
    { fromId: maya.id, channel: dm(maya, jack), content: 'Room 203 is ready for inspection.', createdAt: day(0, 3) },
    { fromId: jack.id, channel: dm(maya, jack), content: 'Thanks — I will check it after lunch.', createdAt: day(0, 4) },
  ]);
  const [frontDesk] = await db.insert(schema.chatGroups).values({ name: 'Front Desk', createdById: admin.id }).returning();
  await db.insert(schema.chatGroupMembers).values([admin, jack, maya].map((u) => ({ groupId: frontDesk.id, userId: u.id })));
  await db.insert(schema.messages).values([
    { fromId: admin.id, channel: `grp_${frontDesk.id}`, content: 'Welcome to the Front Desk group. Shift handovers go here.', createdAt: day(-1, 9) },
    { fromId: maya.id, channel: `grp_${frontDesk.id}`, content: 'Room 104 key card reader is still being replaced.', createdAt: day(0, 5) },
  ]);
  await db.insert(schema.notifications).values([
    { userId: admin.id, type: 'new_booking', title: 'New Booking', message: 'Reservation R0017 created for James Carter', link: '/booking/reservations', read: false },
    { userId: admin.id, type: 'low_stock', title: 'Low Stock', message: 'Cola Can (330ml) is down to 6', link: '/rooms/inventory', read: false },
    { userId: jack.id, type: 'check_in', title: 'Guest Checked In', message: 'Nigel Gray (R0012) checked into Room #201', link: '/guests/check-in-out', read: true },
    { userId: jack.id, type: 'new_booking', title: 'New Booking', message: 'Reservation R0018 created for Priya Sharma', link: '/booking/reservations', read: false },
    { userId: maya.id, type: 'cancelled', title: 'Reservation Cancelled', message: 'Reservation R0024 has been cancelled', link: '/booking/reservations', read: false },
  ]);
  console.log('Shifts, announcements, chat and notifications seeded');

  // ── Approval requests (pending ones can really be approved or rejected) ─────
  const approval = (by, action, label, summary, method, path, params, body, status, extra = {}) => ({
    requestedById: by.id, action, label, summary, method, path, params, query: {}, body, status, ...extra,
  });
  const [pendingCancel, pendingPayment, pendingDelete, pendingExtend, approvedCancel, rejectedDelete, failedFolio] = await db.insert(schema.approvalRequests).values([
    approval(jack, 'reservation.cancel', 'Cancel a reservation', `Cancel reservation R0018 (${g[1].firstName} ${g[1].lastName})`, 'PUT', `/api/reservation-list/${reservation.R0018.id}`, { id: reservation.R0018.id }, {}, 'pending', { createdAt: day(0, 1) }),
    approval(maya, 'invoice.payment', 'Record a payment', `Record cash payment of 100 on invoice ${invoice.R0005.invoiceNumber}`, 'POST', `/api/invoices/${invoice.R0005.id}/payment`, { id: invoice.R0005.id }, { method: 'cash', amount: 100 }, 'pending', { createdAt: day(0, 2) }),
    approval(raj, 'guest.delete', 'Delete a guest', `Delete guest ${g[19].firstName} ${g[19].lastName} (${g[19].customerId})`, 'DELETE', `/api/guests/${g[19].id}`, { id: g[19].id }, {}, 'pending', { createdAt: day(0, 3) }),
    approval(jack, 'reservation.extend', 'Extend a stay', `Extend reservation R0017 (${g[0].firstName} ${g[0].lastName}) to ${day(4).toISOString().slice(0, 10)}`, 'PUT', `/api/reservation-list/${reservation.R0017.id}/extend`, { id: reservation.R0017.id }, { departureDate: day(4).toISOString().slice(0, 10) }, 'pending', { createdAt: day(0, 4) }),
    approval(maya, 'reservation.cancel', 'Cancel a reservation', `Cancel reservation R0024 (${g[5].firstName} ${g[5].lastName})`, 'PUT', `/api/reservation-list/${reservation.R0024.id}`, { id: reservation.R0024.id }, {}, 'approved', { reviewedById: admin.id, reviewedAt: day(-1, 10), resultStatus: 200, resultMessage: 'Reservation cancelled successfully', createdAt: day(-1, 9) }),
    approval(raj, 'guest.delete', 'Delete a guest', `Delete guest ${g[0].firstName} ${g[0].lastName} (${g[0].customerId})`, 'DELETE', `/api/guests/${g[0].id}`, { id: g[0].id }, {}, 'rejected', { reviewedById: sofia.id, reviewedAt: day(-2, 11), reviewNote: 'Guest has an upcoming stay.', createdAt: day(-2, 9) }),
    approval(jack, 'folio.delete', 'Remove a folio charge', 'Remove a folio charge from R0008', 'DELETE', '/api/folio/00000000-0000-0000-0000-000000000000', { id: '00000000-0000-0000-0000-000000000000' }, {}, 'failed', { reviewedById: admin.id, reviewedAt: day(-3, 10), resultStatus: 404, resultMessage: 'Charge not found', createdAt: day(-3, 9) }),
  ]).returning();
  console.log('Approval requests seeded');

  // ── Activity log: a week of sign-ins, bookings, payments, failures and holds ─
  const log = (user, action, description, entityType, entityId, method, path, statusCode, at, extra = {}) =>
    ({ userId: user?.id ?? null, action, description, entityType, entityId, method, path, statusCode, ip: '127.0.0.1', createdAt: at, ...extra });
  const activity = [
    log(admin, 'auth.login', 'Sign-in succeeded for admin@hotely.com', 'auth', null, 'POST', '/auth/login', 200, day(-6, 8)),
    log(null,  'auth.login', 'Sign-in failed for admin@hotely.com', 'auth', null, 'POST', '/auth/login', 400, day(-6, 7)),
    log(jack,  'auth.login', 'Sign-in succeeded for jack@hotely.com', 'auth', null, 'POST', '/auth/login', 200, day(-5, 7)),
    log(jack,  'reservation_created', `Reservation R0007 created for ${g[11].firstName} ${g[11].lastName}`, 'reservation', reservation.R0007.id, 'POST', '/api/reservation-list', 201, day(-6, 9)),
    log(jack,  'check_in', `${g[10].firstName} ${g[10].lastName} checked into Room #203 (R0006)`, 'reservation', reservation.R0006.id, 'PUT', `/api/reservation-list/${reservation.R0006.id}/check-in`, 200, day(-5, 14)),
    log(jack,  'check_out', `${g[10].firstName} ${g[10].lastName} (R0006) checked out`, 'reservation', reservation.R0006.id, 'PUT', `/api/reservation-list/${reservation.R0006.id}/check-out`, 200, day(-3, 11)),
    log(admin, 'invoices.payment', `PUT /api/invoices/:id/payment → 200`, 'invoice', invoice.R0001.id, 'POST', `/api/invoices/${invoice.R0001.id}/payment`, 200, day(-11, 11)),
    log(maya,  'housekeeping.update', 'PUT /api/housekeeping/:id → 200', 'housekeeping', null, 'PUT', '/api/housekeeping/task', 200, day(-2, 10)),
    log(raj,   'maintenance.create', 'POST /api/maintenance → 201', 'maintenance', null, 'POST', '/api/maintenance', 201, day(-1, 9)),
    log(maya,  'inventory.update', 'PUT /api/inventory/:id → 200', 'inventory', null, 'PUT', '/api/inventory/item', 200, day(-1, 15)),
    log(jack,  'guests.update', 'PUT /api/guests/:id → 200', 'guest', g[3].id, 'PUT', `/api/guests/${g[3].id}`, 200, day(-1, 16)),
    log(jack,  'reservation-list.update', 'PATCH /api/reservation-list/:id → 404', 'reservation', null, 'PATCH', '/api/reservation-list/missing', 404, day(-1, 17)),
    log(maya,  'approval.requested', `Requested approval: ${approvedCancel.summary}`, 'approval', approvedCancel.id, 'PUT', approvedCancel.path, 202, day(-1, 9), { approvalId: approvedCancel.id }),
    log(admin, 'approvals.approve', `Approved: ${approvedCancel.summary} → 200`, 'approval', approvedCancel.id, 'POST', `/api/approvals/${approvedCancel.id}/approve`, 200, day(-1, 10)),
    log(maya,  'reservation_cancelled', `Reservation R0024 cancelled (approved by admin@hotely.com)`, 'reservation', reservation.R0024.id, 'PUT', approvedCancel.path, 200, day(-1, 10), { approvalId: approvedCancel.id }),
    log(raj,   'approval.requested', `Requested approval: ${rejectedDelete.summary}`, 'approval', rejectedDelete.id, 'DELETE', rejectedDelete.path, 202, day(-2, 9), { approvalId: rejectedDelete.id }),
    log(sofia, 'approvals.reject', `Rejected: ${rejectedDelete.summary} — Guest has an upcoming stay.`, 'approval', rejectedDelete.id, 'POST', `/api/approvals/${rejectedDelete.id}/reject`, 200, day(-2, 11)),
    log(jack,  'approval.requested', `Requested approval: ${failedFolio.summary}`, 'approval', failedFolio.id, 'DELETE', failedFolio.path, 202, day(-3, 9), { approvalId: failedFolio.id }),
    log(admin, 'folio.delete', 'DELETE /api/folio/:id → 404 (approved by admin@hotely.com)', 'folio', null, 'DELETE', failedFolio.path, 404, day(-3, 10), { approvalId: failedFolio.id }),
    log(jack,  'approval.requested', `Requested approval: ${pendingCancel.summary}`, 'approval', pendingCancel.id, 'PUT', pendingCancel.path, 202, day(0, 1), { approvalId: pendingCancel.id }),
    log(maya,  'approval.requested', `Requested approval: ${pendingPayment.summary}`, 'approval', pendingPayment.id, 'POST', pendingPayment.path, 202, day(0, 2), { approvalId: pendingPayment.id }),
    log(raj,   'approval.requested', `Requested approval: ${pendingDelete.summary}`, 'approval', pendingDelete.id, 'DELETE', pendingDelete.path, 202, day(0, 3), { approvalId: pendingDelete.id }),
    log(jack,  'approval.requested', `Requested approval: ${pendingExtend.summary}`, 'approval', pendingExtend.id, 'PUT', pendingExtend.path, 202, day(0, 4), { approvalId: pendingExtend.id }),
    log(null,  'maintenance.create', 'POST /api/maintenance → 401', 'maintenance', null, 'POST', '/api/maintenance', 401, day(0, 5)),
    log(admin, 'export.guests', 'GET /api/export/guests → 200', 'export', null, 'GET', '/api/export/guests', 200, day(0, 6)),
    log(admin, 'auth.login', 'Sign-in succeeded for admin@hotely.com', 'auth', null, 'POST', '/auth/login', 200, day(0, 7)),
  ];
  await db.insert(schema.activityLogs).values(activity);
  console.log('Activity log seeded');

  // Sequences continue after the seeded business keys.
  await db.execute(sql.raw(`ALTER SEQUENCE customer_id_seq RESTART WITH ${g.length + 1}`));
  await db.execute(sql.raw(`ALTER SEQUENCE reservation_id_seq RESTART WITH ${R.length + 1}`));
  await db.execute(sql.raw(`ALTER SEQUENCE invoice_id_seq RESTART WITH ${invoiceCount + 1}`));
  await db.execute(sql.raw(`ALTER SEQUENCE maintenance_ticket_id_seq RESTART WITH ${tickets.length + 1}`));

  console.log('\n✓ Seed complete.');
  console.log('  Administrators : admin@hotely.com, sofia@hotely.com  / Admin@123');
  console.log('  Staff          : jack@, maya@, raj@hotely.com         / Staff@123');
  await closeDb();
}

seed().catch((err) => { console.error(err); process.exit(1); });
