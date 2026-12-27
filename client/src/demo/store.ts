// In-memory data for the demo build. Seeded from fixtures.json (captured from the
// real seed script by scripts/capture-demo-fixtures.mjs), with all dates shifted so
// the data is centred on the visitor's "today".
import raw from './fixtures.json';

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
    announcements: [] as Rec[],
    shifts: [] as Rec[],
    tickets: [] as Rec[],
    folio: [] as Rec[],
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
