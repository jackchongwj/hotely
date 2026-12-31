// In-memory data for the demo build. Seeded from fixtures.json (captured from the
// real seed script by scripts/capture-demo-fixtures.mjs), with all dates shifted so
// the data is centred on the visitor's "today".
import raw from './fixtures.json';
import { quoteStay, seedRates, dayKey } from './rates';

export type Rec = Record<string, any>;

export const DAY = 86_400_000;
export const uid = (): string => crypto.randomUUID();
export const iso = (ms: number): string => new Date(ms).toISOString();

// UTC midnight: the client compares dates with new Date().toISOString().slice(0, 10).
export function todayStart(): number {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z)?$/;

function load() {
  const fx = structuredClone(raw) as Rec;

  // The day the fixtures were captured is the seed's "today"; every date moves by the gap between then and now.
  const refDay = Date.parse(fx.capturedOn);
  const delta = todayStart() - refDay;

  const shift = (v: any, key = ''): any => {
    if (typeof v === 'string') {
      return key !== 'dateOfBirth' && ISO_RE.test(v) ? iso(Date.parse(v) + delta) : v;
    }
    if (Array.isArray(v)) return v.map((x) => shift(x));
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shift(x, k)]));
    }
    return v;
  };

  const ref = (v: any) => (v && typeof v === 'object' ? v._id : v ?? null);

  const data = {
    users: shift(fx.users) as Rec[],
    staff: shift(fx.staff) as Rec[],
    roomDetails: shift(fx.roomDetails) as Rec[],
    guests: shift(fx.guests) as Rec[],
    inventory: shift(fx.inventory) as Rec[],
    settings: shift(fx.settings) as Rec,
    // Relations are stored as ids and re-populated on read (see hydrate below).
    rooms: shift(fx.rooms).map((r: Rec) => ({
      ...r,
      roomType: ref(r.roomType),
      housekeeping: ref(r.housekeeping),
      currentReservation: ref(r.currentReservation),
    })) as Rec[],
    reservations: shift(fx.reservations).map((r: Rec) => ({
      ...r,
      customerId: ref(r.customerId),
      roomType: ref(r.roomType),
      room: ref(r.room),
    })) as Rec[],
    housekeeping: shift(fx.housekeeping).map((t: Rec) => ({
      ...t,
      roomId: ref(t.roomId),
      assignedTo: ref(t.assignedTo),
    })) as Rec[],
    notifications: shift(fx.notifications) as Rec[],
    activity: shift(fx.activity) as Rec[],
    // Filled by seedRates once the room types exist.
    ratePlans: [] as Rec[],
    companies: [] as Rec[],
    rates: [] as Rec[],
    packages: [] as Rec[],
    ratePlanPackages: [] as Rec[],
    announcements: [] as Rec[],
    shifts: [] as Rec[],
    tickets: [] as Rec[],
    folio: [] as Rec[],
    masterFolios: [] as Rec[],
    invoices: [] as Rec[],
    paymentLinks: [] as Rec[],
    holds: [] as Rec[],
    currentUser: fx.user as Rec,
    delta,
  };

  seedExtras(data);
  return data;
}

// The seed script leaves these empty, which would make half the screens blank.
function seedExtras(d: ReturnType<typeof load>) {
  const now = Date.now();
  const admin = d.users.find((u) => u.role === 'Administrator') ?? d.users[0];
  const staff = d.users.find((u) => u._id !== admin._id) ?? admin;
  const person = (u: Rec) => ({ _id: u._id, fname: u.fname, lname: u.lname, role: u.role });

  d.announcements = [
    {
      _id: uid(), authorId: person(admin), pinned: true, createdAt: iso(now - 2 * DAY),
      title: 'Fire drill on Thursday',
      content: 'Full evacuation drill at 10:00. Front desk keeps the arrivals list printed and the guest ledger exported beforehand.',
    },
    {
      _id: uid(), authorId: person(admin), pinned: false, createdAt: iso(now - 5 * DAY),
      title: 'New late check-out policy',
      content: 'Late check-out until 14:00 is now free for Suite and Executive guests. Everything else is charged at half a night.',
    },
    {
      _id: uid(), authorId: person(staff), pinned: false, createdAt: iso(now - 8 * DAY),
      title: 'Lobby renovation',
      content: 'The east lift is closed this week. Please direct guests with luggage to the west lift.',
    },
  ];

  // Guarantee something is arriving and departing today so the dashboard is not empty.
  const arriving = d.reservations.find((r) => !r.checkedIn && !r.cancelled && !r.noShow && Date.parse(r.arrivalDate) >= todayStart());
  if (arriving) {
    arriving.arrivalDate = iso(todayStart());
    arriving.daysOfStay = Math.max(1, Math.round((Date.parse(arriving.departureDate) - todayStart()) / DAY));
  }
  const departing = d.reservations
    .filter((r) => r.checkedIn && !r.checkedOut && Date.parse(r.arrivalDate) < todayStart())
    .sort((a, b) => a.departureDate.localeCompare(b.departureDate))[0];
  if (departing) {
    departing.departureDate = iso(todayStart());
    departing.daysOfStay = Math.max(1, Math.round((todayStart() - Date.parse(departing.arrivalDate)) / DAY));
  }

  const week = todayStart() - new Date().getUTCDay() * DAY;
  const slots = [
    ['Front Desk', '07:00', '15:00'],
    ['Front Desk', '15:00', '23:00'],
    ['Housekeeping', '08:00', '16:00'],
  ];
  d.shifts = Array.from({ length: 7 }, (_, i) => i).flatMap((i) =>
    [admin, staff].map((u, j) => {
      const [department, startTime, endTime] = slots[(i + j) % slots.length];
      return {
        _id: uid(), userId: person(u), date: iso(week + i * DAY), startTime, endTime,
        department, notes: '', createdAt: iso(now - 7 * DAY),
      };
    }),
  );

  const room = (n: number) => d.rooms.find((r) => r.roomNumber === n) ?? d.rooms[0];
  const ticket = (
    seq: number, n: number, title: string, description: string, category: string,
    priority: string, status: string, ageDays: number, resolution = '',
  ) => ({
    _id: uid(), ticketNumber: `MT-${String(seq).padStart(4, '0')}`, roomId: room(n)._id,
    title, description, category, priority, status, resolutionNotes: resolution,
    reportedBy: person(staff), assignedTo: status === 'open' ? null : person(admin),
    resolvedAt: status === 'resolved' ? iso(now - (ageDays - 1) * DAY) : null,
    createdAt: iso(now - ageDays * DAY), updatedAt: iso(now - Math.max(ageDays - 1, 0) * DAY),
  });
  d.tickets = [
    ticket(1, 103, 'Bathroom tap dripping', 'Cold tap in the bathroom will not shut off fully.', 'plumbing', 'medium', 'open', 1),
    ticket(2, 105, 'Air conditioning too loud', 'Guest reports a rattle from the unit at night.', 'hvac', 'high', 'in_progress', 2),
    ticket(3, 102, 'Bedside lamp not working', 'Bulb replaced, still dead. Probably the socket.', 'electrical', 'low', 'in_progress', 3),
    ticket(4, 101, 'Safe will not lock', 'In-room safe keypad unresponsive.', 'appliance', 'urgent', 'open', 0),
    ticket(5, 104, 'Wobbly desk chair', 'Replaced the chair leg.', 'furniture', 'low', 'resolved', 6, 'Leg re-fixed, tested.'),
  ];

  const seeded: Rec[] = [
    ...d.activity.map((a: Rec) => ({ ...a, userId: person(admin) })),
    ...d.reservations.slice(0, 8).map((r: Rec, i: number) => {
      const g = d.guests.find((x) => x._id === r.customerId);
      const name = g ? `${g.firstName} ${g.lastName}` : 'Guest';
      return {
        _id: uid(), userId: person(i % 2 ? staff : admin), action: r.checkedIn ? 'check_in' : 'reservation_created',
        description: r.checkedIn ? `${name} checked in (${r.reservationId})` : `Reservation ${r.reservationId} created for ${name}`,
        entityType: 'reservation', entityId: r._id, createdAt: iso(now - (i * 5 + 1) * 3_600_000),
      };
    }),
  ];
  d.activity = seeded.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export const db = load();
seedRates(db, uid);
{
  const corp = db.ratePlans.find((p: Rec) => p.code === 'CORP');
  const co = (name: string, type: string, regNo: string, contact: string, termsDays: number, creditLimit: number | null, commissionPct = 0, plan: Rec | null = null, active = true) =>
    ({ _id: uid(), name, type, regNo, billingContact: contact, billingEmail: `${contact.split(' ')[0].toLowerCase()}@${name.split(' ')[0].toLowerCase()}.example`, billingAddress: '', termsDays, creditLimit, ratePlanId: plan?._id ?? null, commissionPct, active });
  db.companies.push(
    co('Petronas Dagangan Berhad', 'company', '198201008750', 'Nurul Huda', 30, 20000, 0, corp),
    co('Axiata Group', 'company', '199201012345', 'Daniel Teo', 45, 15000, 0, corp),
    co('Sunrise Travel & Tours', 'travel_agent', '201101005512', 'Farah Aziz', 30, null, 10),
    co('Old Mill Trading', 'company', '', 'Gopal Rao', 14, 3000, 0, null, false),
  );
  // A few stays already billed to a company, so the page and the reservation list have something to show.
  db.reservations.filter((r: Rec) => !r.cancelled).slice(0, 6).forEach((r: Rec, i: number) => { if (i % 2 === 0) r.companyId = db.companies[i % 3]._id; });
}

// Each night of a stay keeps the price it was booked at, as the real server stores it, so repricing a room type
// never changes a booking that already exists. Moving the dates keeps the nights that overlap; a new room type reprices them all.
const rateBook = new Map<string, { type: string; rates: Record<string, number> }>();
const nightKeys = (r: Rec): string[] =>
  Array.from({ length: Math.max(1, r.daysOfStay) }, (_, i) => iso(Date.parse(String(r.arrivalDate).slice(0, 10)) + i * DAY).slice(0, 10));

export function defaultPlanOf(): Rec {
  const plan = db.ratePlans.find((p: Rec) => p.isDefault);
  if (!plan) throw new Error('The demo has no default rate plan.');
  return plan;
}

/** The plan a stay was sold under (the default plan for one booked before plans existed). */
export const planOf = (r: Rec): Rec => db.ratePlans.find((p: Rec) => p._id === r.ratePlanId) ?? defaultPlanOf();

/** What a new night costs under the stay's plan, at today's rates. */
function nightPrice(r: Rec, key: string): number {
  const type = db.roomDetails.find((t) => t._id === r.roomType);
  const plan = planOf(r);
  const rows = db.rates.filter((x: Rec) => x.ratePlanId === plan._id && x.roomTypeId === r.roomType);
  const next = dayKey(Date.parse(`${key}T00:00:00Z`) + DAY);
  return quoteStay(rows, type?.price ?? 0, key, next, r.numAdults ?? 1).nights[0].rate;
}

/** Repricing every night, as when the plan or room type changes. */
export const forgetNights = (r: Rec) => rateBook.delete(r._id);

export function nightRatesOf(r: Rec): Record<string, number> {
  let book = rateBook.get(r._id);
  if (!book || book.type !== r.roomType) { book = { type: r.roomType, rates: {} }; rateBook.set(r._id, book); }
  const keys = nightKeys(r);
  for (const k of Object.keys(book.rates)) if (!keys.includes(k)) delete book.rates[k];
  for (const k of keys) book.rates[k] ??= nightPrice(r, k);
  return book.rates;
}
export const roomChargeOf = (r: Rec): number => +Object.values(nightRatesOf(r)).reduce((s, x) => s + x, 0).toFixed(2);
/** The stay as invoice lines: one per run of nights at the same rate. */
export function rateGroupsOf(r: Rec): { rate: number; nights: number; total: number }[] {
  const groups: { rate: number; nights: number; total: number }[] = [];
  for (const [, rate] of Object.entries(nightRatesOf(r)).sort(([a], [b]) => a.localeCompare(b))) {
    const last = groups[groups.length - 1];
    if (last && last.rate === rate) last.nights += 1;
    else groups.push({ rate, nights: 1, total: 0 });
  }
  return groups.map((g) => ({ ...g, total: +(g.rate * g.nights).toFixed(2) }));
}
/** Room revenue earned on a day (YYYY-MM-DD): that night at its booked rate, for guests who have checked in. */
export const earnedOn = (dateKey: string): number =>
  +db.reservations.filter((r) => !r.cancelled && !r.noShow && r.checkedIn).reduce((s, r) => s + (nightRatesOf(r)[dateKey] ?? 0), 0).toFixed(2);
db.reservations.forEach(nightRatesOf);

// ─── Hydration (ids → populated objects, matching the real API's response shapes) ──

const byId = (list: Rec[], id: any) => list.find((x) => x._id === id) ?? null;
export const person = (u: Rec | null) =>
  u ? { _id: u._id, fname: u.fname, lname: u.lname, role: u.role } : null;

export function hydrateRoom(r: Rec): Rec {
  const res = r.currentReservation ? byId(db.reservations, r.currentReservation) : null;
  return {
    ...r,
    roomType: byId(db.roomDetails, r.roomType),
    housekeeping: r.housekeeping ? byId(db.housekeeping, r.housekeeping) : null,
    currentReservation: res ? { ...res, customerId: byId(db.guests, res.customerId) } : null,
  };
}

export function hydrateReservation(r: Rec): Rec {
  const room = r.room ? byId(db.rooms, r.room) : null;
  return {
    ...r,
    roomCharge: roomChargeOf(r),
    company: (() => { const c = r.companyId ? byId(db.companies, r.companyId) : null; return c ? { _id: c._id, name: c.name } : null; })(),
    ratePlan: (() => { const p = planOf(r); return p ? { _id: p._id, code: p.code, name: p.name } : null; })(),
    customerId: byId(db.guests, r.customerId),
    roomType: byId(db.roomDetails, r.roomType),
    room: room ? { ...room, roomType: byId(db.roomDetails, room.roomType) } : null,
  };
}

export function hydrateTask(t: Rec): Rec {
  const room = byId(db.rooms, t.roomId);
  return {
    ...t,
    roomId: room ? { ...room, roomType: byId(db.roomDetails, room.roomType) } : null,
    assignedTo: person(byId(db.users, t.assignedTo) ?? byId(db.staff, t.assignedTo)),
  };
}

export function hydrateTicket(t: Rec): Rec {
  const room = t.roomId ? byId(db.rooms, t.roomId) : null;
  return {
    ...t,
    roomId: room ? { _id: room._id, roomNumber: room.roomNumber, roomStatus: room.roomStatus } : null,
  };
}

export function logActivity(action: string, description: string, entityType?: string, entityId?: string) {
  db.activity.unshift({
    _id: uid(), userId: person(db.currentUser), action, description,
    entityType, entityId, createdAt: new Date().toISOString(),
  });
}

export function notify(type: string, title: string, message: string, link: string) {
  const n = {
    _id: uid(), userId: db.currentUser._id, type, title, message, link, read: false,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  db.notifications.push(n);
  return n;
}
