import 'dotenv/config';
import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import { eq, sql } from 'drizzle-orm';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getDb, closeDb } from './db/client.js';
import * as schema from './db/schema.js';
import { invoiceTaxes } from './utils/invoiceTaxes.js';
import { backfillNights } from './db/backfillNights.js';
import { ensureSeasonalRates } from './db/seasonalRates.js';
import { seedCompanies, billStaysToCompanies } from './db/seedCompanies.js';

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

// A fixed seed, so the "random" filler bookings are the same every time the data is rebuilt.
const rng = (() => { let a = 20261228; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
const pick = (list) => list[Math.floor(rng() * list.length)];
const between = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));

async function seed() {
  await truncateAll();

  // ── Hotel settings (kept). Blank profile fields and a zero deposit are filled so every screen has something to show.
  let [settings] = await db.select().from(schema.hotelSettings).limit(1);
  if (!settings) {
    [settings] = await db.insert(schema.hotelSettings).values({ name: 'HOTELY', currency: 'MYR', currencySymbol: 'RM' }).returning();
  }
  const fill = {};
  if (!settings.address) fill.address = '28 Jalan Sultan Ismail, 50250 Kuala Lumpur, Malaysia';
  if (!settings.phone) fill.phone = '+603 2161 8800';
  if (!settings.email) fill.email = 'reservations@hotely.example';
  if (!settings.website) fill.website = 'https://hotely.example';
  if (!settings.depositPercent && settings.depositType !== 'fixed') fill.depositPercent = 30;
  if (!settings.sstRate) fill.sstRate = 8;
  if (!settings.tourismTaxPerNight) fill.tourismTaxPerNight = 10;
  if (Object.keys(fill).length) [settings] = await db.update(schema.hotelSettings).set(fill).where(eq(schema.hotelSettings.id, settings.id)).returning();
  const depositOf = (roomCharge) => money(settings.depositType === 'fixed' ? Math.min(settings.depositFixed ?? 0, roomCharge) : roomCharge * (settings.depositPercent ?? 0) / 100);

  // ── Users: two administrators, four staff ───────────────────────────────────
  const hash = (pw) => bcrypt.hash(pw, 10);
  const adminPw = await hash('Admin@123');
  const staffPw = await hash('Staff@123');
  const [admin, jack, maya, raj, sofia, daniel] = await db.insert(schema.users).values([
    { fname: 'Admin',  lname: 'User',   email: 'admin@hotely.com',  role: 'Administrator', password: adminPw },
    { fname: 'Jack',   lname: 'Chong',  email: 'jack@hotely.com',   role: 'User',          password: staffPw },
    { fname: 'Maya',   lname: 'Lim',    email: 'maya@hotely.com',   role: 'User',          password: staffPw },
    { fname: 'Raj',    lname: 'Kumar',  email: 'raj@hotely.com',    role: 'User',          password: staffPw },
    { fname: 'Sofia',  lname: 'Ng',     email: 'sofia@hotely.com',  role: 'Administrator', password: adminPw },
    { fname: 'Daniel', lname: 'Teo',    email: 'daniel@hotely.com', role: 'User',          password: staffPw },
  ]).returning();
  console.log('Users seeded');

  // ── Room types and rooms: 18 rooms over four floors ─────────────────────────
  const [standard, deluxe, suite, executive] = await db.insert(schema.roomDetails).values([
    { name: 'Standard',  description: 'Compact city-view room with a queen bed and work desk.',  price: 129 },
    { name: 'Deluxe',    description: 'Spacious room with a king bed, sofa and rain shower.',      price: 189 },
    { name: 'Suite',     description: 'One-bedroom suite with a separate lounge and bathtub.',      price: 329 },
    { name: 'Executive', description: 'Top-floor corner room with skyline views and lounge access.', price: 459 },
  ]).returning();
  const type = { standard, deluxe, suite, executive };
  const typeName = Object.fromEntries(Object.entries(type).map(([k, t]) => [t.id, t.name]));

  // ── Rate plans and packages: the default plan, a corporate rate 15% under standard, and bed and breakfast ──
  const [, corporate, bedAndBreakfast] = await db.insert(schema.ratePlans).values([
    { code: 'BAR',  name: 'Best Available Rate', description: "The standard price. With no rates set it is each room type's standard price.", kind: 'public', isDefault: true },
    { code: 'CORP', name: 'Corporate rate',      description: 'For companies with a signed agreement', kind: 'corporate' },
    { code: 'BNB',  name: 'Bed and breakfast',   description: 'Room with breakfast for every guest', kind: 'package' },
  ]).returning();
  const [breakfast] = await db.insert(schema.packages).values([
    { code: 'BKF',     name: 'Breakfast',        price: 25, posting: 'per_person', taxable: true },
    { code: 'AIRPORT', name: 'Airport transfer', price: 80, posting: 'per_stay',   taxable: false },
  ]).returning();
  await db.insert(schema.ratePlanPackages).values({ ratePlanId: bedAndBreakfast.id, packageId: breakfast.id });
  const rateYear = new Date().getUTCFullYear();
  const yearRate = (plan, t, price) => ({ ratePlanId: plan.id, roomTypeId: t.id, validFrom: `${rateYear}-01-01`, validTo: `${rateYear + 1}-12-31`, price, extraAdult: 30 });
  await db.insert(schema.rates).values([
    ...[standard, deluxe, suite, executive].map((t) => yearRate(corporate, t, Math.round(t.price * 0.85))),
    ...[standard, deluxe, suite, executive].map((t) => yearRate(bedAndBreakfast, t, t.price)),
  ]);
  await ensureSeasonalRates(db);
  console.log('Rate plans seeded');

  const roomPlan = [
    [101, standard], [102, standard], [103, standard], [104, standard], [105, standard], [106, standard],
    [201, deluxe], [202, deluxe], [203, deluxe], [204, deluxe], [205, deluxe], [206, deluxe],
    [301, suite], [302, suite], [303, suite], [304, suite],
    [401, executive], [402, executive],
  ];
  const seededRooms = await db.insert(schema.rooms).values(roomPlan.map(([roomNumber, t]) => ({ roomNumber, roomTypeId: t.id, roomStatus: 'Vacant' }))).returning();
  const room = Object.fromEntries(seededRooms.map((r) => [r.roomNumber, r]));
  const BROKEN = [104, 303]; // Maintenance and Out Of Order: never given to a guest
  // Rooms a booking of each type can use, and how many bookings of a type may overlap on one night.
  const roomsOfType = (t) => roomPlan.filter(([n, rt]) => rt === t && !BROKEN.includes(n)).map(([n]) => n);
  console.log('Room types and rooms seeded');

  // ── Guests: many countries, a duplicate-ID pair, a deleted guest ────────────
  const guestRows = [
    ['Farhan', 'Ismail', 'Malaysia'], ['Chloe', 'Whitfield', 'United Kingdom'], ['Rohan', 'Mehta', 'India'], ['Mei Xin', 'Lau', 'Singapore'],
    ['Haziq', 'Zulkifli', 'Malaysia'], ['Isabella', 'Rossi', 'Italy'], ['Kenji', 'Watanabe', 'Japan'], ['Nadia', 'Yusof', 'Malaysia'],
    ['Oliver', 'Grant', 'Australia'], ['Ying', 'Zhao', 'China'], ['Amir', 'Hakim', 'Malaysia'], ['Sophie', 'Dubois', 'France'],
    ['Arjun', 'Nair', 'India'], ['Hannah', 'Becker', 'Germany'], ['Jae-won', 'Park', 'South Korea'], ['Thandiwe', 'Moyo', 'South Africa'],
    ['Lim', 'Jia Hui', 'Malaysia'], ['Mateo', 'Fernandez', 'Spain'], ['Aiko', 'Sato', 'Japan'], ['Daniel', 'Okoye', 'Nigeria'],
    ['Zara', 'Khan', 'Pakistan'], ['Ethan', 'Brooks', 'United States'], ['Putri', 'Anjani', 'Indonesia'], ['Lars', 'Nilsson', 'Sweden'],
    ['Syafiqah', 'Rahman', 'Malaysia'], ['Noor', 'Al-Farsi', 'Oman'], ['Vikram', 'Singh', 'India'], ['Camille', 'Laurent', 'France'],
    ['Tan', 'Boon Kiat', 'Malaysia'], ['Emma', 'Clarke', 'New Zealand'], ['Farhan', 'Ismail', 'Malaysia'], ['Rohan', 'Mehta', 'India'],
  ];
  const DELETED = 30, DUP_ID = 31;
  const guestData = guestRows.map(([firstName, lastName, nationality], i) => ({
    customerId: `C${String(i + 1).padStart(4, '0')}`,
    firstName, lastName, nationality,
    phone: nationality === 'Malaysia' ? `+601${between(1, 9)}${String(between(2000000, 9999999))}` : `+${between(20, 99)}${String(between(100000000, 999999999))}`,
    email: `${firstName}.${lastName}${i + 1}@example.com`.toLowerCase().replace(/[^a-z0-9.@]/g, ''),
    identification: i === DUP_ID ? 'P4810327' : nationality === 'Malaysia' ? `${between(80, 99)}${String(between(1, 12)).padStart(2, '0')}${String(between(1, 28)).padStart(2, '0')}-14-${between(1000, 9999)}` : `P${4810325 + i}`,
    dateOfBirth: new Date(Date.UTC(1962 + (i * 5) % 40, i % 12, 1 + (i * 7) % 27)),
    address: nationality === 'Malaysia' ? `${10 + i} Jalan Bukit Bintang, 55100 Kuala Lumpur` : `${10 + i} Main Street, ${nationality}`,
    notes: { 5: 'Allergic to feather pillows.', 11: 'Celebrating an anniversary; arrange a welcome note.', 16: 'Regular guest, prefers high floor.', 22: 'Arrives late; hold the room.' }[i] ?? '',
    isDeleted: i === DELETED, // a second "Farhan Ismail", removed from the guest list
  }));
  const g = await db.insert(schema.guests).values(guestData).returning();
  const nationalityById = Object.fromEntries(g.map((x) => [x.id, x.nationality]));
  console.log('Guests seeded');

  const uploadsDir = fileURLToPath(new URL('./uploads/', import.meta.url));
  mkdirSync(uploadsDir, { recursive: true });
  const tinyPdf = '%PDF-1.1\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n';
  const docs = [[0, 'seed-passport-C0001.pdf', 'passport.pdf'], [5, 'seed-passport-C0006.pdf', 'passport.pdf'], [11, 'seed-licence-C0012.pdf', 'driving-licence.pdf'], [11, 'seed-booking-C0012.pdf', 'booking-confirmation.pdf']];
  for (const [, filename] of docs) writeFileSync(`${uploadsDir}${filename}`, tinyPdf);
  await db.insert(schema.guestDocuments).values(docs.map(([i, filename, originalName]) => ({ guestId: g[i].id, filename, originalName })));

  // Cards guests left on file: brand, last four digits and expiry only, as the app itself stores them.
  const thisYear = new Date().getFullYear();
  const cards = [[0, 'Visa', '4242', 12, thisYear + 2, true], [0, 'Mastercard', '5100', 6, thisYear + 1, false], [3, 'Mastercard', '4444', 11, thisYear + 1, true],
    [5, 'Visa', '1881', 3, thisYear + 3, true], [8, 'UnionPay', '6212', 2, thisYear + 2, true], [11, 'American Express', '0005', 9, thisYear + 2, true], [11, 'Visa', '0119', 1, thisYear + 4, false]];
  await db.insert(schema.guestCards).values(cards.map(([i, brand, last4, expiryMonth, expiryYear, isDefault]) => ({
    guestId: g[i].id, holderName: `${g[i].firstName} ${g[i].lastName}`, brand, last4, expiryMonth, expiryYear, isDefault,
  })));
  console.log('Guest cards seeded');

  // ── Reservations ────────────────────────────────────────────────────────────
  // status: out = checked out, in = checked in, ok = confirmed, x = cancelled, ns = no-show.
  // `tag` names the scenarios the payment, hold and platform data below hang off.
  const S = (tag, status, gi, t, arr, dep, ch, o = {}) => ({ tag, status, gi, t, arr, dep, ch, adults: 2, ...o });
  const plan = [
    // Checked out: every way a folio can end
    S('cashCard',       'out', 0,  'standard',  -24, -21, 'Walk-in'),
    S('stripeDeposit',  'out', 1,  'deluxe',    -20, -16, 'Online', { adults: 1 }),
    S('bdcPaid',        'out', 2,  'suite',     -18, -14, 'Booking.com', { children: 1 }),
    S('agodaPaid',      'out', 3,  'deluxe',    -15, -12, 'Agoda'),
    S('transfer',       'out', 4,  'executive', -13, -10, 'Phone'),
    S('wallet',         'out', 5,  'standard',   -9,  -7, 'Online', { adults: 1 }),
    S('agodaOverdue',   'out', 6,  'standard',   -8,  -5, 'Agoda', { adults: 1 }),
    S('goodwill',       'out', 7,  'deluxe',     -6,  -3, 'Travel Agent'),
    S('unpaidOut',      'out', 8,  'standard',   -5,  -2, 'Walk-in', { adults: 1 }),
    // In house
    S('inPaid',         'in',  9,  'deluxe',     -3,   2, 'Online'),
    S('inHold',         'in',  10, 'suite',      -2,   3, 'Phone', { adults: 1, late: true }),
    S('inAgoda',        'in',  11, 'standard',   -2,   1, 'Agoda'),
    S('inBdc',          'in',  12, 'deluxe',     -1,   3, 'Booking.com', { early: true }),
    S('leavesToday',    'in',  13, 'standard',   -4,   0, 'Travel Agent', { children: 2 }),
    S('overdueOut',     'in',  14, 'executive',  -3,  -1, 'Online', { adults: 1 }),
    S('arrivedToday',   'in',  15, 'deluxe',      0,   2, 'Walk-in'),
    // Arriving today or late
    S('todayLink',      'ok',  16, 'suite',       0,   3, 'Online', { assign: true }),
    S('todayDeposit',   'ok',  17, 'standard',    0,   2, 'Phone', { adults: 1, early: true, assign: true }),
    S('todayBdc',       'ok',  18, 'deluxe',      0,   4, 'Booking.com', { assign: true }),
    S('lateArrival',    'ok',  19, 'standard',   -1,   2, 'Online', { adults: 1 }),
    // Upcoming
    S('upBillplz',      'ok',  20, 'suite',       2,   5, 'Online', { children: 1 }),
    S('upAgoda',        'ok',  21, 'standard',    5,   8, 'Agoda'),
    S('upBdcLong',      'ok',  22, 'standard',   18,  25, 'Booking.com'),
    S('upExec',         'ok',  23, 'executive',   9,  12, 'Phone'),
    S('upExec2',        'ok',  24, 'executive',   9,  12, 'Online', { adults: 1 }),
    S('upAgent',        'ok',  25, 'deluxe',     14,  17, 'Travel Agent'),
    S('upFar',          'ok',  26, 'deluxe',     35,  38, 'Phone'),
    // Cancelled and no-show
    S('xEarly',         'x',   27, 'standard',   12,  14, 'Online'),
    S('xLate',          'x',   28, 'deluxe',      3,   5, 'Online'),
    S('xBdc',           'x',   29, 'standard',    6,   8, 'Booking.com'),
    S('noShow',         'ns',  5,  'standard',   -3,  -1, 'Phone', { adults: 1 }),
  ];

  // Filler: a steady spread of stays over the last six weeks and the next six, so charts and filters have a history.
  const CAP = { standard: 5, deluxe: 6, suite: 3, executive: 2 }; // usable rooms of each type
  const fits = (t, arr, dep) => {
    for (let d = arr; d < dep; d++) if (plan.filter((p) => p.t === t && p.status !== 'x' && p.arr <= d && d < p.dep).length >= CAP[t]) return false;
    return true;
  };
  const CHANNEL_MIX = ['Online', 'Online', 'Online', 'Phone', 'Walk-in', 'Travel Agent', 'Booking.com', 'Booking.com', 'Agoda'];
  const TYPE_MIX = ['standard', 'standard', 'deluxe', 'deluxe', 'deluxe', 'suite', 'executive'];
  let guestCursor = 0;
  const addFiller = (status, lo, hi, tries) => {
    for (let k = 0; k < tries; k++) {
      const t = pick(TYPE_MIX), nights = between(1, 5), arr = between(lo, hi), dep = arr + nights;
      if (status === 'out' && dep > -1) continue;
      if (status === 'ok' && arr < 3) continue;
      if (!fits(t, arr, dep)) continue;
      plan.push(S(null, status, 6 + (guestCursor++ % 24), t, arr, dep, pick(CHANNEL_MIX), { adults: between(1, 2), children: rng() < 0.2 ? 1 : 0 }));
      return;
    }
  };
  for (let i = 0; i < 26; i++) addFiller('out', -44, -6, 30);
  for (let i = 0; i < 16; i++) addFiller('ok', 3, 44, 30);
  for (let i = 0; i < 3; i++) addFiller('x', 4, 40, 30);

  // Rooms: in-house guests and a few arrivals are given a room that is free for their dates.
  const taken = Object.fromEntries(roomPlan.map(([n]) => [n, []]));
  const freeRoom = (t, arr, dep) => roomsOfType(t).find((n) => taken[n].every(([a, d]) => dep <= a || arr >= d));
  for (const p of plan) {
    if (p.status === 'x' || p.status === 'ns') continue;
    if (p.status === 'ok' && !p.assign) continue;
    const n = freeRoom(type[p.t], p.arr, p.dep) ?? freeRoom(type[p.t], p.arr, p.arr + 1);
    if (n) { p.roomNo = n; taken[n].push([p.arr, p.dep]); }
  }

  const unhoused = plan.filter((p) => (p.status === 'in' || p.status === 'out' || p.assign) && !p.roomNo);
  if (unhoused.length) throw new Error(`No free room for: ${unhoused.map((p) => `${p.tag ?? ''} ${p.t} ${p.arr}..${p.dep}`).join('; ')}`);

  const reservationRows = plan.map((p, i) => ({
    reservationId: `R${String(i + 1).padStart(4, '0')}`,
    customerId: g[p.gi].id,
    numAdults: p.adults, numChildren: p.children ?? 0,
    arrivalDate: day(p.arr), departureDate: day(p.dep), daysOfStay: p.dep - p.arr,
    roomTypeId: type[p.t].id,
    bookingChannel: p.ch,
    checkedIn: p.status === 'in' || p.status === 'out',
    checkedOut: p.status === 'out',
    cancelled: p.status === 'x' || p.status === 'ns',
    noShow: p.status === 'ns',
    earlyCheckIn: !!p.early, lateCheckOut: !!p.late,
    roomId: p.roomNo ? room[p.roomNo].id : null,
    createdAt: day(Math.min(p.arr, 0) - between(3, 12)), modifiedAt: day(Math.min(p.arr, 0) - 2),
  }));
  const R = await db.insert(schema.reservations).values(reservationRows).returning();
  plan.forEach((p, i) => { p.row = R[i]; p.code = R[i].reservationId; });
  const rv = Object.fromEntries(plan.filter((p) => p.tag).map((p) => [p.tag, p]));
  console.log(`Reservations seeded (${R.length})`);
  const nightsWritten = await backfillNights(db);
  console.log(`Nightly rates seeded (${nightsWritten.nights} nights)`);

  // Room status follows the reservations: in-house rooms are Occupied, plus two unavailable rooms.
  for (const r of R.filter((x) => x.checkedIn && !x.checkedOut)) {
    await db.update(schema.rooms).set({ roomStatus: 'Occupied', currentReservationId: r.id }).where(eq(schema.rooms.id, r.roomId));
  }
  await db.update(schema.rooms).set({ roomStatus: 'Maintenance' }).where(eq(schema.rooms.id, room[104].id));
  await db.update(schema.rooms).set({ roomStatus: 'Out Of Order' }).where(eq(schema.rooms.id, room[303].id));

  // ── Folio charges ───────────────────────────────────────────────────────────
  const folioPlan = {
    transfer:     [['Spa', 'Couples massage', 240], ['Room Service', 'Dinner for two', 96.5]],
    cashCard:     [['Minibar', 'Minibar: 2 drinks', 16]],
    goodwill:     [['Laundry', 'Laundry: 6 items', 33], ['Parking', 'Parking: 3 nights', 45]],
    unpaidOut:    [['Room Service', 'Late-night supper', 38], ['Phone', 'International call', 12]],
    inPaid:       [['Minibar', 'Minibar: snacks', 22]],
    inHold:       [['Room Service', 'Breakfast in room', 64], ['Spa', 'Aromatherapy session', 180]],
    inBdc:        [['Laundry', 'Laundry: 4 items', 28], ['Parking', 'Parking: 2 nights', 30]],
    leavesToday:  [['Minibar', 'Minibar: soft drinks', 14], ['Room Service', 'Family dinner', 88]],
    overdueOut:   [['Room Service', 'Breakfast x2', 72]],
    arrivedToday: [['Parking', 'Parking: 2 nights', 30]],
  };
  const folioRows = Object.entries(folioPlan).flatMap(([tag, items]) =>
    items.map(([category, description, amount]) => ({ reservationId: rv[tag].row.id, category, description, amount, addedById: jack.id })));
  await db.insert(schema.folios).values(folioRows);

  // ── Invoices and the payment ledger ─────────────────────────────────────────
  let invoiceCount = 0;
  const nightsOf = (p) => p.dep - p.arr;
  const roomCharge = (p) => type[p.t].price * nightsOf(p);
  const extrasOf = (p) => (p.tag ? folioPlan[p.tag] ?? [] : []).reduce((s, f) => s + f[2], 0);
  const taxesFor = (p, subtotal) => invoiceTaxes({ subtotal, roomCharge: money(roomCharge(p)), nights: nightsOf(p), nationality: nationalityById[p.row.customerId], settings });
  const roomTotal = (p) => taxesFor(p, roomCharge(p)).total;
  const fullTotal = (p) => taxesFor(p, roomCharge(p) + extrasOf(p)).total;
  const depositFor = (p) => depositOf(roomCharge(p));

  let receiptCount = 0;
  const receipt = (original) => {
    const filename = `seed-receipt-${++receiptCount}.pdf`;
    writeFileSync(`${uploadsDir}${filename}`, tinyPdf);
    return { receiptFilename: filename, receiptOriginalName: original, receiptUploadedAt: new Date() };
  };

  // Payment row builders. `at` is a day offset.
  const cash = (amount, at, extra = {}) => ({ method: 'cash', amount, paidAt: day(at, 11), ...extra });
  const card = (amount, at, brand, last4, approval, extra = {}) => ({ method: 'card', amount, paidAt: day(at, 12), cardBrand: brand, cardLast4: last4, approvalCode: approval, reference: `${brand.toUpperCase()}-${last4}`, ...extra });
  const wallet = (amount, at, walletType, extra = {}) => ({ method: 'wallet', amount, paidAt: day(at, 13), walletType, reference: walletType, ...extra });
  const transfer = (amount, at, ref, extra = {}) => ({ method: 'bank_transfer', amount, paidAt: day(at, 10), reference: ref, ...extra });
  const online = (amount, at, provider, ref, extra = {}) => ({ method: 'online', amount, paidAt: day(at, 15), provider, providerRef: ref, reference: ref, ...extra });
  const ota = (p, amount, ref, payout, extra = {}) => ({
    method: 'ota', amount, paidAt: day(Math.min(p.arr, 0) - 4, 9), reference: ref, otaName: p.ch,
    payoutStatus: payout?.received ? 'received' : 'pending', payoutReceivedAt: payout?.received ? day(payout.received, 10) : null, payoutReference: payout?.received ? payout.ref : null, ...extra,
  });

  const invoice = {}, ledgers = {};
  const makeInvoice = async (p, status, payments = [], extra = {}) => {
    const items = [{ description: `${typeName[p.row.roomTypeId]} × ${nightsOf(p)} night${nightsOf(p) !== 1 ? 's' : ''}`, quantity: nightsOf(p), unitPrice: type[p.t].price, total: money(roomCharge(p)) }];
    for (const [category, description, amount] of (p.tag ? folioPlan[p.tag] ?? [] : [])) items.push({ description: `${category}: ${description}`, quantity: 1, unitPrice: amount, total: money(amount) });
    const subtotal = money(items.reduce((s, i) => s + i.total, 0));
    const taxes = taxesFor(p, subtotal);
    const { total } = taxes;
    const rows = payments.map((row) => ({ kind: 'payment', status: 'succeeded', isDeposit: false, reference: '', ...row }));
    const amountPaid = money(rows.reduce((s, r) => (r.status !== 'succeeded' ? s : s + (r.kind === 'refund' ? -r.amount : r.amount)), 0));
    const balance = Math.max(money(total - amountPaid), 0);
    const finalStatus = status === 'void' ? 'void' : balance <= 0 ? 'paid' : amountPaid > 0 ? 'partial' : extra.sentAt ? 'sent' : 'draft';
    const [inv] = await db.insert(schema.invoices).values({
      invoiceNumber: `INV-${String(++invoiceCount).padStart(4, '0')}`,
      reservationId: p.row.id, guestId: p.row.customerId, subtotal, ...taxes, status: finalStatus,
      amountPaid, balance, dueDate: p.row.departureDate, createdAt: day(Math.min(p.arr, 0)), ...extra,
    }).returning();
    await db.insert(schema.invoiceLineItems).values(items.map((it, position) => ({ ...it, invoiceId: inv.id, position })));
    const inserted = rows.length ? await db.insert(schema.invoicePayments).values(rows.map((r) => ({ ...r, invoiceId: inv.id, recordedById: r.method === 'online' || r.method === 'ota' ? null : jack.id }))).returning() : [];
    invoice[p.tag ?? p.code] = inv; ledgers[p.tag ?? p.code] = inserted;
    return inv;
  };

  // ·· Checked out ··
  const full = (p) => fullTotal(p);
  await makeInvoice(rv.cashCard, 'paid', [cash(200, -23), card(money(full(rv.cashCard) - 200), -21, 'Visa', '4421', 'A83921')]);
  await makeInvoice(rv.stripeDeposit, 'paid', [
    online(depositFor(rv.stripeDeposit), -27, 'stripe', 'cs_live_a1B2c3', { isDeposit: true }),
    card(money(full(rv.stripeDeposit) - depositFor(rv.stripeDeposit)), -16, 'Mastercard', '5531', 'B20417'),
  ]);
  await makeInvoice(rv.bdcPaid, 'paid', [ota(rv.bdcPaid, full(rv.bdcPaid), 'BDC-4410231', { received: -2, ref: 'MBB-TRF-88210' })]);
  await makeInvoice(rv.agodaPaid, 'paid', [ota(rv.agodaPaid, full(rv.agodaPaid), 'AGD-7730412', { received: -1, ref: 'MBB-TRF-88307' })]);
  await makeInvoice(rv.transfer, 'paid', [transfer(depositFor(rv.transfer), -20, 'TRF-20931', { isDeposit: true, ...receipt('maybank-transfer-slip.pdf') }), transfer(money(full(rv.transfer) - depositFor(rv.transfer)), -10, 'TRF-21377', receipt('final-transfer.pdf'))]);
  await makeInvoice(rv.wallet, 'paid', [wallet(full(rv.wallet), -7, 'Apple Pay', { approvalCode: 'W55102' })]);
  await makeInvoice(rv.agodaOverdue, 'paid', [ota(rv.agodaOverdue, full(rv.agodaOverdue), 'AGD-7728846', null)]);
  const goodwillAmount = full(rv.goodwill);
  await makeInvoice(rv.goodwill, 'paid', [card(goodwillAmount, -3, 'Amex', '1009', 'C66120')]);
  const goodwillPaid = ledgers.goodwill[0];
  await db.insert(schema.invoicePayments).values({ invoiceId: invoice.goodwill.id, method: 'card', kind: 'refund', amount: 40, reference: 'Goodwill: noisy room', refundOfId: goodwillPaid.id, paidAt: day(-2, 10), cardBrand: 'Amex', cardLast4: '1009', recordedById: admin.id });
  await db.update(schema.invoices).set({ amountPaid: money(goodwillAmount - 40), balance: 40, status: 'partial' }).where(eq(schema.invoices.id, invoice.goodwill.id));
  await makeInvoice(rv.unpaidOut, 'sent', [cash(100, -5, { isDeposit: true })], { sentAt: day(-2, 12) });

  // ·· In house ··
  await makeInvoice(rv.inPaid, 'paid', [online(full(rv.inPaid), -3, 'billplz', 'bp_x7k2m9')]);
  await makeInvoice(rv.inHold, 'partial', [cash(depositFor(rv.inHold), -9, { isDeposit: true })]);
  await makeInvoice(rv.inAgoda, 'paid', [ota(rv.inAgoda, roomTotal(rv.inAgoda), 'AGD-7741530', null)]);
  await makeInvoice(rv.inBdc, 'partial', [ota(rv.inBdc, roomTotal(rv.inBdc), 'BDC-4418877', null)]);
  await makeInvoice(rv.leavesToday, 'partial', [card(150, -4, 'Visa', '0077', 'D31044')]);
  await makeInvoice(rv.overdueOut, 'partial', [wallet(200, -3, 'Google Pay', { isDeposit: true })]);
  await makeInvoice(rv.arrivedToday, 'paid', [
    card(full(rv.arrivedToday) - 20, 0, 'Mastercard', '8810', 'E90311'),
    card(20, 0, 'Mastercard', '8810', '', { status: 'failed', reference: 'Declined', paidAt: day(0, 12) }),
    cash(20, 0),
  ]);

  // ·· Upcoming and arriving ··
  await makeInvoice(rv.todayLink, 'draft', [], {});
  await makeInvoice(rv.todayDeposit, 'partial', [cash(depositFor(rv.todayDeposit), -2, { isDeposit: true, ...receipt('deposit-receipt.pdf') })]);
  await makeInvoice(rv.todayBdc, 'paid', [ota(rv.todayBdc, roomTotal(rv.todayBdc), 'BDC-4421905', null)]);
  await makeInvoice(rv.lateArrival, 'draft', []);
  await makeInvoice(rv.upBillplz, 'partial', [online(depositFor(rv.upBillplz), -1, 'billplz', 'bp_q4n8w1', { isDeposit: true })]);
  await makeInvoice(rv.upAgoda, 'paid', [ota(rv.upAgoda, roomTotal(rv.upAgoda), 'AGD-7750021', null)]);
  await makeInvoice(rv.upBdcLong, 'paid', [ota(rv.upBdcLong, roomTotal(rv.upBdcLong), 'BDC-4425310', null)]);
  await makeInvoice(rv.upExec, 'partial', [card(depositFor(rv.upExec), -3, 'Visa', '2210', 'F11872', { isDeposit: true })]);
  await makeInvoice(rv.upExec2, 'draft', []);
  await makeInvoice(rv.upAgent, 'draft', [], { sentAt: day(-1, 10) });
  await makeInvoice(rv.upFar, 'draft', []);

  // ·· Cancelled and no-show: deposits refunded, kept or voided ··
  await makeInvoice(rv.xEarly, 'paid', [cash(depositFor(rv.xEarly), -6, { isDeposit: true })]);
  const early = ledgers.xEarly[0];
  await db.insert(schema.invoicePayments).values({ invoiceId: invoice.xEarly.id, method: 'cash', kind: 'refund', amount: early.amount, reference: 'Cancelled in time: deposit returned', refundOfId: early.id, isDeposit: true, paidAt: day(-1, 10), recordedById: jack.id });
  await db.update(schema.invoices).set({ amountPaid: 0, balance: invoice.xEarly.total, status: 'void' }).where(eq(schema.invoices.id, invoice.xEarly.id));
  await makeInvoice(rv.xLate, 'partial', [card(depositFor(rv.xLate), -4, 'Visa', '3320', 'G40028', { isDeposit: true })]);
  await makeInvoice(rv.xBdc, 'void', []);
  await makeInvoice(rv.noShow, 'partial', [cash(depositFor(rv.noShow), -8, { isDeposit: true })]);

  // ·· Filler stays ··
  const methods = ['cash', 'card', 'wallet', 'bank_transfer', 'online'];
  const brands = ['Visa', 'Mastercard', 'Amex'];
  const OTAS = ['Booking.com', 'Agoda'];
  // Past stays that are billed to companies (below) get no guest invoice, so their nights are billed once, to the company.
  const pastStays = plan.filter((x) => x.status === 'out' && !x.tag).slice(0, 7);
  pastStays.forEach((x) => { x.companyBilled = true; });
  for (const p of plan.filter((x) => !x.tag && !x.companyBilled)) {
    const total = fullTotal(p);
    const nth = p.code.slice(1);
    if (p.status === 'x') { await makeInvoice(p, 'void', []); continue; }
    if (p.status === 'out') {
      let pay;
      if (OTAS.includes(p.ch)) pay = [ota(p, total, `${p.ch === 'Agoda' ? 'AGD' : 'BDC'}-${5000000 + +nth * 37}`, p.dep < -12 ? { received: p.dep + 12, ref: `MBB-TRF-${90000 + +nth}` } : null)];
      else {
        const m = methods[+nth % methods.length];
        pay = [m === 'cash' ? cash(total, p.dep) : m === 'card' ? card(total, p.dep, brands[+nth % 3], String(1000 + +nth * 13).slice(0, 4), `H${10000 + +nth * 7}`)
          : m === 'wallet' ? wallet(total, p.dep, +nth % 2 ? 'Apple Pay' : 'Google Pay') : m === 'bank_transfer' ? transfer(total, p.dep, `TRF-${30000 + +nth}`, receipt('transfer-slip.pdf'))
          : online(total, p.dep, +nth % 2 ? 'billplz' : 'stripe', `${+nth % 2 ? 'bp_' : 'cs_live_'}${crypto.randomBytes(4).toString('hex')}`)];
      }
      await makeInvoice(p, 'paid', pay);
    } else {
      if (OTAS.includes(p.ch)) await makeInvoice(p, 'paid', [ota(p, roomTotal(p), `${p.ch === 'Agoda' ? 'AGD' : 'BDC'}-${5000000 + +nth * 37}`, null)]);
      else if (+nth % 2) await makeInvoice(p, 'partial', [card(depositFor(p), -2, brands[+nth % 3], String(2000 + +nth * 11).slice(0, 4), `J${20000 + +nth}`, { isDeposit: true })]);
      else await makeInvoice(p, 'draft', []);
    }
  }
  console.log(`Folios and invoices seeded (${invoiceCount} invoices)`);

  // ── Pay links: pending, expired and paid; card holds: held, captured, released ─
  const link = (tag, amount, isDeposit, status, extra = {}) => ({
    token: crypto.randomBytes(24).toString('base64url'), invoiceId: invoice[tag].id, amount, isDeposit, status,
    sentTo: g[rv[tag].gi].email, expiresAt: day(2), createdById: jack.id, createdAt: day(-1, 9), ...extra,
  });
  await db.insert(schema.paymentLinks).values([
    link('todayLink', depositFor(rv.todayLink), true, 'pending'),
    link('lateArrival', depositFor(rv.lateArrival), true, 'pending', { expiresAt: day(-1), createdAt: day(-4, 9) }),
    link('stripeDeposit', depositFor(rv.stripeDeposit), true, 'paid', { provider: 'stripe', providerRef: 'cs_live_a1B2c3', paidAt: day(-27, 15), createdAt: day(-28, 9), expiresAt: day(-25) }),
    link('upExec2', depositFor(rv.upExec2), true, 'cancelled', { createdAt: day(-3, 10) }),
  ]);
  await db.insert(schema.cardHolds).values([
    { reservationId: rv.inHold.row.id, amount: 500, status: 'held', cardBrand: 'Visa', cardLast4: '4242', approvalCode: 'H77201', note: 'Incidentals hold at check-in', placedById: jack.id, createdAt: day(-2, 14) },
    { reservationId: rv.leavesToday.row.id, amount: 300, status: 'captured', capturedAmount: 150, cardBrand: 'Visa', cardLast4: '0077', approvalCode: 'H77188', note: 'Incidentals hold', placedById: jack.id, resolvedById: maya.id, createdAt: day(-4, 14), resolvedAt: day(-4, 15) },
    { reservationId: rv.cashCard.row.id, amount: 200, status: 'released', cardBrand: 'Visa', cardLast4: '4421', approvalCode: 'H66310', note: 'Incidentals hold', placedById: jack.id, resolvedById: jack.id, createdAt: day(-24, 14), resolvedAt: day(-21, 10) },
    { reservationId: rv.arrivedToday.row.id, amount: 250, status: 'held', cardBrand: 'Mastercard', cardLast4: '8810', approvalCode: 'H90410', note: 'Walk-in incidentals hold', placedById: maya.id, createdAt: day(0, 6) },
  ]);

  // ── Booking.com and Agoda: imported bookings, and the ones that need attention ─
  const platformOf = (ch) => (ch === 'Agoda' ? 'agoda' : 'booking-com');
  const channelRows = plan.filter((p) => ['Booking.com', 'Agoda'].includes(p.ch)).map((p) => {
    const inv = ledgers[p.tag ?? p.code]?.find((x) => x.method === 'ota');
    return {
      platform: platformOf(p.ch), platformBookingId: inv?.reference ?? `${p.ch === 'Agoda' ? 'AGD' : 'BDC'}-${6000000 + +p.code.slice(1)}`,
      status: p.status === 'x' ? 'cancelled' : 'imported', reservationId: p.row.id, guestName: `${g[p.gi].firstName} ${g[p.gi].lastName}`,
      message: p.status === 'x' ? 'The platform cancelled this booking.' : '', receivedAt: day(Math.min(p.arr, 0) - 4, 9), updatedAt: day(Math.min(p.arr, 0) - 4, 9),
      payload: { bookingId: inv?.reference, roomType: typeName[p.row.roomTypeId], arrival: day(p.arr).toISOString().slice(0, 10), departure: day(p.dep).toISOString().slice(0, 10), prepaid: !!inv },
    };
  });
  // The platform later changed Booking.com's BDC-4418877: staff have to look at it.
  Object.assign(channelRows.find((r) => r.platformBookingId === 'BDC-4418877'), { status: 'needs_review', message: 'The platform changed this booking after it was imported (departure moved a day later). Check it and update the stay by hand.', updatedAt: day(0, 8) });
  await db.insert(schema.channelBookings).values([
    ...channelRows,
    { platform: 'booking-com', platformBookingId: 'BDC-4430017', status: 'error', reservationId: null, guestName: 'Marco Bianchi', message: 'The room type "Penthouse" does not exist here. The hotel still has to honour this booking: create the reservation by hand.', receivedAt: day(-1, 16), updatedAt: day(-1, 16), payload: { bookingId: 'BDC-4430017', roomType: 'Penthouse', arrival: day(8).toISOString().slice(0, 10), departure: day(10).toISOString().slice(0, 10), prepaid: true } },
    { platform: 'agoda', platformBookingId: 'AGD-7755403', status: 'error', reservationId: null, guestName: 'Yuki Hayashi', message: 'No Executive room is free on those dates. The hotel still has to honour this booking: find the guest another room.', receivedAt: day(0, 4), updatedAt: day(0, 4), payload: { bookingId: 'AGD-7755403', roomType: 'Executive', arrival: day(9).toISOString().slice(0, 10), departure: day(12).toISOString().slice(0, 10), prepaid: true } },
  ]);
  console.log('Pay links, holds and platform bookings seeded');

  // ── Housekeeping: every status and priority, overdue, due today, due later ──
  const hk = (type, description, status, priority, roomNo, due, extra = {}) => ({
    type, description, status, priority, roomId: room[roomNo].id, dueDate: day(due),
    createdDate: day(Math.min(due, 0) - 1), category: type === 'Maintenance' ? 'Maintenance' : 'Housekeeping',
    completedDate: status === 'Completed' ? day(Math.min(due, 0)) : null, ...extra,
  });
  await db.insert(schema.housekeeping).values([
    hk('Cleaning',    'Full room cleaning after checkout.',        'Pending',     'High',   103, 0,  { assignedToId: maya.id }),
    hk('Cleaning',    'Prepare for arrival: suite turndown.',      'Pending',     'High',   302, 0,  { assignedToId: maya.id }),
    hk('Cleaning',    'Daily service, extra towels requested.',    'In Progress', 'Medium', 204, 0,  { assignedToId: daniel.id }),
    hk('Cleaning',    'Overdue: deep clean after long stay.',      'Pending',     'High',   105, -1),
    hk('Cleaning',    'Overdue: refresh bed linen.',               'In Progress', 'Medium', 102, -1, { assignedToId: raj.id }),
    hk('Maintenance', 'Fix air conditioning unit.',                'In Progress', 'High',   104, 0,  { assignedToId: raj.id }),
    hk('Maintenance', 'Replace bathroom pipe.',                    'Pending',     'High',   303, 1),
    hk('Maintenance', 'Replace shower head.',                      'Completed',   'Low',    202, -3, { assignedToId: raj.id }),
    hk('Inspection',  'Pre-arrival room inspection.',              'Pending',     'Medium', 205, 1,  { assignedToId: jack.id }),
    hk('Inspection',  'Fire-safety check, third floor.',           'Pending',     'Low',    301, 5),
    hk('Restocking',  'Replenish minibar and toiletries.',         'In Progress', 'Low',    401, 0,  { assignedToId: maya.id }),
    hk('Restocking',  'Restock towels after checkout.',            'Completed',   'Medium', 304, -5, { assignedToId: maya.id }),
    hk('Cleaning',    'Deep clean after extended stay.',           'Completed',   'High',   206, -2, { assignedToId: daniel.id }),
    hk('Cleaning',    'Window and curtain cleaning.',              'Pending',     'Low',    201, 4),
    hk('Cleaning',    'Post-checkout clean, executive room.',      'Pending',     'High',   402, 1,  { assignedToId: maya.id }),
    hk('Inspection',  'Welcome-note setup for anniversary guest.', 'Pending',     'Medium', 301, 0,  { assignedToId: jack.id }),
  ]);
  console.log('Housekeeping tasks seeded');

  // ── Maintenance tickets: every status, priority and category ────────────────
  const ticket = (n, roomNo, title, category, priority, status, extra = {}) => ({
    ticketNumber: `MT-${String(n).padStart(4, '0')}`, roomId: roomNo ? room[roomNo].id : null, title, category, priority, status,
    description: `${title}. Reported by staff.`, reportedById: jack.id,
    createdAt: day(-(12 - n)), resolvedAt: status === 'resolved' || status === 'closed' ? day(-(10 - n)) : null,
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
    ticket(11, 106, 'Card-reader on door misreads keys', 'electrical', 'medium', 'open'),
    ticket(12, 402, 'Window seal whistles in wind', 'furniture', 'low', 'open'),
  ];
  await db.insert(schema.maintenanceTickets).values(tickets);
  console.log('Maintenance tickets seeded');

  // ── Inventory: out of stock, critical (<=10), low (<=30) and in stock ───────
  const stock = [
    ['LIN-001', 'Bath Towel (White)', 'Linens', 140, 9], ['LIN-002', 'Hand Towel (White)', 'Linens', 92, 5.5], ['LIN-003', 'Bed Sheet (King)', 'Linens', 64, 26],
    ['LIN-004', 'Pillow Case', 'Linens', 160, 4.5], ['LIN-005', 'Duvet Cover', 'Linens', 12, 34], ['LIN-006', 'Bathrobe', 'Linens', 0, 30],
    ['TOI-001', 'Shampoo (50ml)', 'Toiletries', 26, 1.3], ['TOI-002', 'Conditioner (50ml)', 'Toiletries', 24, 1.3], ['TOI-003', 'Soap Bar (30g)', 'Toiletries', 210, 0.8],
    ['TOI-004', 'Body Lotion (50ml)', 'Toiletries', 7, 1.6], ['TOI-005', 'Toothbrush Kit', 'Toiletries', 34, 1], ['TOI-006', 'Shower Cap', 'Toiletries', 29, 0.3],
    ['CLN-001', 'All-Purpose Cleaner', 'Cleaning Supplies', 16, 6.5], ['CLN-002', 'Disinfectant Wipes', 'Cleaning Supplies', 44, 4], ['CLN-003', 'Glass Cleaner', 'Cleaning Supplies', 9, 5.5],
    ['CLN-004', 'Floor Polish (5L)', 'Cleaning Supplies', 6, 38],
    ['MBA-001', 'Mineral Water (500ml)', 'Minibar', 96, 2.5], ['MBA-002', 'Cola Can (330ml)', 'Minibar', 5, 3.2], ['MBA-003', 'Chocolate Bar', 'Minibar', 48, 3],
    ['MBA-004', 'Mixed Nuts', 'Minibar', 20, 3.8], ['MBA-005', 'Orange Juice (250ml)', 'Minibar', 0, 3.4], ['MBA-006', 'Local Coffee Sachets', 'Minibar', 70, 1.2],
  ];
  await db.insert(schema.inventory).values(stock.map(([code, name, type, amount, price]) => ({ code, name, description: `${name} for guest rooms.`, type, amount, price })));
  const stockRows = await db.select().from(schema.inventory);
  const item = Object.fromEntries(stockRows.map((i) => [i.code, i]));
  const move = (code, kind, quantity, reason, user, at) => ({
    inventoryId: item[code].id, kind, quantity, balanceAfter: item[code].amount, reason, userId: user.id, createdAt: day(at),
  });
  await db.insert(schema.inventoryMovements).values([
    move('LIN-001', 'received', 60, 'Supplier delivery #5107', maya, -10),
    move('LIN-001', 'used', -24, 'Weekly turnover', maya, -6),
    move('TOI-004', 'used', -12, 'Restocked rooms 201-206', maya, -3),
    move('MBA-002', 'used', -18, 'Minibar refills', raj, -2),
    move('MBA-002', 'received', 24, 'Supplier delivery #5122', jack, -1),
    move('LIN-006', 'adjusted', -8, 'Quantity edited on the item', jack, -4),
    move('CLN-004', 'used', -2, 'Corridor polish', daniel, -2),
  ]);

  const [applied, open] = await db.insert(schema.stockCounts).values([
    { note: 'Month-end count', status: 'applied', countedById: maya.id, appliedById: admin.id, appliedAt: day(-8, 11), createdAt: day(-9, 16) },
    { note: 'Weekly spot check', status: 'open', countedById: daniel.id, createdAt: day(-1, 17) },
  ]).returning();
  const line = (count, code, counted, expected = item[code].amount) => ({ countId: count.id, inventoryId: item[code].id, expected, counted, unitPrice: item[code].price });
  await db.insert(schema.stockCountLines).values([
    line(applied, 'LIN-001', 132, 138), line(applied, 'LIN-002', 92, 92), line(applied, 'TOI-003', 205, 210),
    line(open, 'LIN-001', 138), line(open, 'LIN-003', 58, 64), line(open, 'TOI-001', 26), line(open, 'MBA-001', 100, 96), line(open, 'CLN-001', 14, 16),
  ]);
  console.log('Inventory seeded');

  // ── Shifts for the last 3 and next 6 days, incl. a night shift ──────────────
  const staffRota = [[jack, 'Front Desk', '07:00', '15:00'], [maya, 'Housekeeping', '08:00', '16:00'], [raj, 'Maintenance', '09:00', '17:00'], [sofia, 'Management', '09:00', '18:00'], [daniel, 'Front Desk', '15:00', '23:00'], [jack, 'Front Desk', '22:00', '06:00']];
  const shiftRows = [];
  for (let off = -3; off <= 6; off++) {
    staffRota.forEach(([u, department, startTime, endTime], i) => {
      if ((off + i) % 3 === 2 && i < 4) return; // days off
      if (i === 5 && off % 2) return;           // night shift every other day
      shiftRows.push({ userId: u.id, date: day(off), startTime, endTime, department, notes: i === 5 ? 'Night audit' : '' });
    });
  }
  await db.insert(schema.shifts).values(shiftRows);

  // ── Announcements, chat, notifications ──────────────────────────────────────
  const bdc = rv.todayBdc, ng = (p) => `${g[p.gi].firstName} ${g[p.gi].lastName}`;
  await db.insert(schema.announcements).values([
    { authorId: admin.id, title: 'Fire drill on Friday', content: 'All staff assemble at the car park at 10:00. Guests will be informed at check-in.', pinned: true, createdAt: day(-2) },
    { authorId: sofia.id, title: 'Platform bookings', content: 'Booking.com and Agoda stays are prepaid. Mark them as prepaid on the Process Payment page and enter the platform reference.', pinned: true, createdAt: day(-3) },
    { authorId: sofia.id, title: 'New check-out process', content: 'Please confirm the invoice balance with the guest before marking a stay as checked out.', pinned: false, createdAt: day(-4) },
    { authorId: jack.id, title: 'Lost property box', content: 'Items found in rooms are kept behind the front desk for 30 days.', pinned: false, createdAt: day(-7) },
    { authorId: admin.id, title: 'Holiday rota published', content: 'The rota for next month is on the Shift Schedule page.', pinned: false, createdAt: day(-1) },
  ]);
  const dm = (a, b) => `dm_${[a.id, b.id].sort().join('_')}`;
  await db.insert(schema.messages).values([
    { fromId: admin.id, channel: 'all', content: `Good morning all. ${plan.filter((p) => p.arr === 0 && p.status === 'ok').length} arrivals still to check in today.`, createdAt: day(0, 1) },
    { fromId: jack.id, channel: 'all', content: 'Room 104 is still out for air-con repair.', createdAt: day(0, 2) },
    { fromId: maya.id, channel: dm(maya, jack), content: 'Room 302 is ready for inspection.', createdAt: day(0, 3) },
    { fromId: jack.id, channel: dm(maya, jack), content: 'Thanks. I will check it after lunch.', createdAt: day(0, 4) },
  ]);
  const [frontDesk] = await db.insert(schema.chatGroups).values({ name: 'Front Desk', createdById: admin.id }).returning();
  await db.insert(schema.chatGroupMembers).values([admin, jack, maya, daniel].map((u) => ({ groupId: frontDesk.id, userId: u.id })));
  await db.insert(schema.messages).values([
    { fromId: admin.id, channel: `grp_${frontDesk.id}`, content: 'Welcome to the Front Desk group. Shift handovers go here.', createdAt: day(-1, 9) },
    { fromId: maya.id, channel: `grp_${frontDesk.id}`, content: 'Room 104 key card reader is still being replaced.', createdAt: day(0, 5) },
    { fromId: daniel.id, channel: `grp_${frontDesk.id}`, content: `${ng(rv.lateArrival)} has not arrived yet. Pay link for the deposit has expired.`, createdAt: day(0, 6) },
  ]);
  await db.insert(schema.notifications).values([
    { userId: admin.id, type: 'new_booking', title: 'New Booking', message: `Reservation ${rv.upBdcLong.code} imported from Booking.com for ${ng(rv.upBdcLong)}`, link: '/booking/reservations', read: false },
    { userId: admin.id, type: 'low_stock', title: 'Low Stock', message: 'Cola Can (330ml) is down to 5', link: '/rooms/inventory', read: false },
    { userId: admin.id, type: 'alert', title: 'Booking needs attention', message: 'Booking.com BDC-4430017 could not be imported: unknown room type.', link: '/settings/hotel', read: false },
    { userId: jack.id, type: 'check_in', title: 'Guest Checked In', message: `${ng(rv.arrivedToday)} (${rv.arrivedToday.code}) checked into Room #${rv.arrivedToday.roomNo}`, link: '/guests/check-in-out', read: true },
    { userId: jack.id, type: 'new_booking', title: 'New Booking', message: `Reservation ${rv.upBillplz.code} created for ${ng(rv.upBillplz)}`, link: '/booking/reservations', read: false },
    { userId: maya.id, type: 'cancelled', title: 'Reservation Cancelled', message: `Reservation ${rv.xLate.code} has been cancelled`, link: '/booking/reservations', read: false },
  ]);
  console.log('Shifts, announcements, chat and notifications seeded');

  // ── Approval requests (pending ones can really be approved or rejected) ─────
  const approval = (by, action, label, summary, method, path, params, body, status, extra = {}) => ({
    requestedById: by.id, action, label, summary, method, path, params, query: {}, body, status, ...extra,
  });
  const pendingGuest = g[19];
  const [pendingCancel, pendingPayment, pendingDelete, pendingExtend, approvedCancel, rejectedDelete, failedFolio] = await db.insert(schema.approvalRequests).values([
    approval(jack, 'reservation.cancel', 'Cancel a reservation', `Cancel reservation ${rv.upFar.code} (${ng(rv.upFar)})`, 'PUT', `/api/reservation-list/${rv.upFar.row.id}`, { id: rv.upFar.row.id }, {}, 'pending', { createdAt: day(0, 1) }),
    approval(maya, 'invoice.payment', 'Record a payment', `Record cash payment of 100 on invoice ${invoice.todayDeposit.invoiceNumber}`, 'POST', `/api/invoices/${invoice.todayDeposit.id}/payment`, { id: invoice.todayDeposit.id }, { method: 'cash', amount: 100 }, 'pending', { createdAt: day(0, 2) }),
    approval(raj, 'guest.delete', 'Delete a guest', `Delete guest ${pendingGuest.firstName} ${pendingGuest.lastName} (${pendingGuest.customerId})`, 'DELETE', `/api/guests/${pendingGuest.id}`, { id: pendingGuest.id }, {}, 'pending', { createdAt: day(0, 3) }),
    approval(jack, 'reservation.extend', 'Extend a stay', `Extend reservation ${rv.inPaid.code} (${ng(rv.inPaid)}) to ${day(4).toISOString().slice(0, 10)}`, 'PUT', `/api/reservation-list/${rv.inPaid.row.id}/extend`, { id: rv.inPaid.row.id }, { departureDate: day(4).toISOString().slice(0, 10) }, 'pending', { createdAt: day(0, 4) }),
    approval(maya, 'reservation.cancel', 'Cancel a reservation', `Cancel reservation ${rv.xLate.code} (${ng(rv.xLate)})`, 'PUT', `/api/reservation-list/${rv.xLate.row.id}`, { id: rv.xLate.row.id }, {}, 'approved', { reviewedById: admin.id, reviewedAt: day(-1, 10), resultStatus: 200, resultMessage: 'Reservation cancelled successfully', createdAt: day(-1, 9) }),
    approval(raj, 'guest.delete', 'Delete a guest', `Delete guest ${ng(rv.upBillplz)} (${g[rv.upBillplz.gi].customerId})`, 'DELETE', `/api/guests/${g[rv.upBillplz.gi].id}`, { id: g[rv.upBillplz.gi].id }, {}, 'rejected', { reviewedById: sofia.id, reviewedAt: day(-2, 11), reviewNote: 'Guest has an upcoming stay.', createdAt: day(-2, 9) }),
    approval(jack, 'folio.delete', 'Remove a folio charge', `Remove a folio charge from ${rv.inHold.code}`, 'DELETE', '/api/folio/00000000-0000-0000-0000-000000000000', { id: '00000000-0000-0000-0000-000000000000' }, {}, 'failed', { reviewedById: admin.id, reviewedAt: day(-3, 10), resultStatus: 404, resultMessage: 'Charge not found', createdAt: day(-3, 9) }),
  ]).returning();
  console.log('Approval requests seeded');

  // ── Activity log: a week of sign-ins, bookings, payments, failures and holds ─
  const log = (user, action, description, entityType, entityId, method, path, statusCode, at, extra = {}) =>
    ({ userId: user?.id ?? null, action, description, entityType, entityId, method, path, statusCode, ip: '127.0.0.1', createdAt: at, ...extra });
  const activity = [
    log(admin, 'auth.login', 'Sign-in succeeded for admin@hotely.com', 'auth', null, 'POST', '/auth/login', 200, day(-6, 8)),
    log(null,  'auth.login', 'Sign-in failed for admin@hotely.com', 'auth', null, 'POST', '/auth/login', 400, day(-6, 7)),
    log(jack,  'auth.login', 'Sign-in succeeded for jack@hotely.com', 'auth', null, 'POST', '/auth/login', 200, day(-5, 7)),
    log(jack,  'reservation_created', `Reservation ${rv.unpaidOut.code} created for ${ng(rv.unpaidOut)}`, 'reservation', rv.unpaidOut.row.id, 'POST', '/api/reservation-list', 201, day(-6, 9)),
    log(jack,  'check_in', `${ng(rv.leavesToday)} checked into Room #${rv.leavesToday.roomNo} (${rv.leavesToday.code})`, 'reservation', rv.leavesToday.row.id, 'PUT', `/api/reservation-list/${rv.leavesToday.row.id}/check-in`, 200, day(-4, 14)),
    log(jack,  'check_out', `${ng(rv.goodwill)} (${rv.goodwill.code}) checked out`, 'reservation', rv.goodwill.row.id, 'PUT', `/api/reservation-list/${rv.goodwill.row.id}/check-out`, 200, day(-3, 11)),
    log(jack,  'invoices.payment', `Card payment recorded on ${invoice.goodwill.invoiceNumber}`, 'invoice', invoice.goodwill.id, 'POST', `/api/invoices/${invoice.goodwill.id}/payment`, 200, day(-3, 12)),
    log(admin, 'invoices.refund', `Refunded 40.00 on ${invoice.goodwill.invoiceNumber}: Goodwill`, 'invoice', invoice.goodwill.id, 'POST', `/api/invoices/${invoice.goodwill.id}/payments/${ledgers.goodwill[0].id}/refund`, 200, day(-2, 10)),
    log(admin, 'payments.payout', `Booking.com payout received for ${invoice.bdcPaid.invoiceNumber} (MBB-TRF-88210)`, 'invoice', invoice.bdcPaid.id, 'PUT', `/api/invoices/${invoice.bdcPaid.id}/payments/${ledgers.bdcPaid[0].id}/payout`, 200, day(-2, 10)),
    log(null,  'channels.import', `Booking.com BDC-4430017 could not be imported`, 'channel', null, 'POST', '/api/channels/booking-com/bookings', 200, day(-1, 16)),
    log(maya,  'housekeeping.update', 'PUT /api/housekeeping/:id → 200', 'housekeeping', null, 'PUT', '/api/housekeeping/task', 200, day(-2, 10)),
    log(raj,   'maintenance.create', 'POST /api/maintenance → 201', 'maintenance', null, 'POST', '/api/maintenance', 201, day(-1, 9)),
    log(maya,  'inventory.update', 'PUT /api/inventory/:id → 200', 'inventory', null, 'PUT', '/api/inventory/item', 200, day(-1, 15)),
    log(jack,  'guests.update', 'PUT /api/guests/:id → 200', 'guest', g[3].id, 'PUT', `/api/guests/${g[3].id}`, 200, day(-1, 16)),
    log(jack,  'reservation-list.update', 'PATCH /api/reservation-list/:id → 404', 'reservation', null, 'PATCH', '/api/reservation-list/missing', 404, day(-1, 17)),
    log(maya,  'approval.requested', `Requested approval: ${approvedCancel.summary}`, 'approval', approvedCancel.id, 'PUT', approvedCancel.path, 202, day(-1, 9), { approvalId: approvedCancel.id }),
    log(admin, 'approvals.approve', `Approved: ${approvedCancel.summary} → 200`, 'approval', approvedCancel.id, 'POST', `/api/approvals/${approvedCancel.id}/approve`, 200, day(-1, 10)),
    log(maya,  'reservation_cancelled', `Reservation ${rv.xLate.code} cancelled (approved by admin@hotely.com)`, 'reservation', rv.xLate.row.id, 'PUT', approvedCancel.path, 200, day(-1, 10), { approvalId: approvedCancel.id }),
    log(raj,   'approval.requested', `Requested approval: ${rejectedDelete.summary}`, 'approval', rejectedDelete.id, 'DELETE', rejectedDelete.path, 202, day(-2, 9), { approvalId: rejectedDelete.id }),
    log(sofia, 'approvals.reject', `Rejected: ${rejectedDelete.summary}. Guest has an upcoming stay.`, 'approval', rejectedDelete.id, 'POST', `/api/approvals/${rejectedDelete.id}/reject`, 200, day(-2, 11)),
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
  // ── Companies, and what they owe ────────────────────────────────────────────
  // Done last so the company invoices take the invoice numbers after the ones above. Past stays are billed to companies,
  // so the receivables report has debts of different ages; a few coming stays are booked to them too.
  const firms = Object.fromEntries((await seedCompanies(db, { corporatePlanId: corporate.id })).map((c) => [c.name, c]));
  const axiata = firms['Axiata Group'], petronas = firms['Petronas Dagangan Berhad'], sunrise = firms['Sunrise Travel & Tours'];
  const billed = [
    [axiata, { paid: 100 }], [axiata, { group: 'Annual conference' }], [axiata, { group: 'Annual conference' }],
    [petronas, {}], [petronas, { paid: 100 }], [sunrise, {}], [petronas, {}],
  ].slice(0, pastStays.length).map(([c, extra], i) => ({ reservationId: pastStays[i].row.id, companyId: c.id, ...extra }));
  await billStaysToCompanies(db, billed);
  const comingStays = plan.filter((p) => p.status === 'ok' && !p.tag).slice(0, 3);
  for (const [i, p] of comingStays.entries()) await db.update(schema.reservations).set({ companyId: [petronas, axiata, sunrise][i].id }).where(eq(schema.reservations.id, p.row.id));
  console.log(`Companies seeded (${Object.keys(firms).length}), ${billed.length} past stays billed to them`);

  await db.execute(sql.raw(`ALTER SEQUENCE invoice_id_seq RESTART WITH ${invoiceCount + 1}`));
  await db.execute(sql.raw(`ALTER SEQUENCE maintenance_ticket_id_seq RESTART WITH ${tickets.length + 1}`));

  console.log('\n✓ Seed complete.');
  console.log('  Administrators : admin@hotely.com, sofia@hotely.com  / Admin@123');
  console.log('  Staff          : jack@, maya@, raj@, daniel@hotely.com / Staff@123');
  await closeDb();
}

seed().catch((err) => { console.error(err); process.exit(1); });
