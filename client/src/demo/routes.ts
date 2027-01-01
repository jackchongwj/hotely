// Mock implementation of the Hotely HTTP API for the demo build. Request and
// response shapes mirror server/controllers so the real client code runs unchanged.
import { quoteStay, packageLines, maskOf, daysOf, ALL_DAYS, dayKey } from './rates';
import {
  db, DAY, uid, iso, todayStart, person, logActivity, notify, nightRatesOf, roomChargeOf, rateGroupsOf, earnedOn, planOf, defaultPlanOf, forgetNights,
  hydrateRoom, hydrateReservation, hydrateTask, hydrateTicket,
  type Rec,
} from './store';

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

type Ctx = { params: Record<string, string>; query: URLSearchParams; body: any; form: FormData | null };
type Handler = (c: Ctx) => any;
type Route = { method: string; re: RegExp; keys: string[]; handler: Handler; status: number };

const routes: Route[] = [];
function add(method: string, path: string, handler: Handler, status = 200) {
  const keys: string[] = [];
  const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  routes.push({ method, re, keys, handler, status });
}
const get = (p: string, h: Handler) => add('GET', p, h);
const post = (p: string, h: Handler, s = 201) => add('POST', p, h, s);
const put = (p: string, h: Handler) => add('PUT', p, h);
const patch = (p: string, h: Handler) => add('PATCH', p, h);
const del = (p: string, h: Handler) => add('DELETE', p, h);

export async function dispatch(method: string, url: URL, body: any, form: FormData | null): Promise<Response> {
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = r.re.exec(url.pathname);
    if (!m) continue;
    const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
    try {
      const out = r.handler({ params, query: url.searchParams, body, form });
      return json(out, r.status);
    } catch (e) {
      if (e instanceof HttpError) return json({ message: e.message }, e.status);
      throw e;
    }
  }
  return json({ message: `Not available in the demo: ${method} ${url.pathname}` }, 404);
}

const json = (data: unknown, status: number) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

// ─── helpers ──────────────────────────────────────────────────────────────────

const find = (list: Rec[], id: string, what: string): Rec => {
  const row = list.find((x) => x._id === id);
  if (!row) throw new HttpError(404, `${what} not found`);
  return row;
};

function paginate<T>(rows: T[], q: URLSearchParams, defLimit: number) {
  const page = Math.max(1, Number(q.get('page')) || 1);
  const limit = Math.max(1, Number(q.get('limit')) || defLimit);
  return { total: rows.length, page, pages: Math.max(1, Math.ceil(rows.length / limit)), rows: rows.slice((page - 1) * limit, page * limit) };
}

const includes = (hay: string, needle: string) => hay.toLowerCase().includes(needle.toLowerCase());
const guestName = (g: Rec | null) => (g ? `${g.firstName} ${g.lastName}` : 'Guest');
const nextCode = (prefix: string, list: Rec[], key: string) =>
  `${prefix}${String(Math.max(0, ...list.map((x) => parseInt(String(x[key]).slice(prefix.length), 10) || 0)) + 1).padStart(4, '0')}`;
const nights = (arrival: string, departure: string) => Math.max(1, Math.round((Date.parse(departure) - Date.parse(arrival)) / DAY));
const revenueOf = roomChargeOf;
const live = (r: Rec) => !r.cancelled && !r.noShow;
const sameDay = (iso1: string, dayMs: number) => Math.floor(Date.parse(iso1) / DAY) * DAY === dayMs;

// ─── auth ─────────────────────────────────────────────────────────────────────

const DEMO_PASSWORDS: Record<string, string> = { 'admin@hotely.com': 'Admin@123', 'jack@hotely.com': 'Staff@123' };
export const SESSION_KEY = 'hotely-demo-session';

export function restoreSession() {
  const id = sessionStorage.getItem(SESSION_KEY);
  if (id === 'none') return null;
  const user = db.users.find((u) => u._id === id) ?? db.users.find((u) => u.role === 'Administrator') ?? db.users[0];
  db.currentUser = user;
  return user;
}

post('/auth/login', ({ body }) => {
  const user = db.users.find((u) => u.email === String(body?.email).toLowerCase());
  if (!user || DEMO_PASSWORDS[user.email] !== body?.password) throw new HttpError(401, 'Invalid email or password.');
  db.currentUser = user;
  sessionStorage.setItem(SESSION_KEY, user._id);
  return { message: 'Login successful', user };
}, 200);
post('/auth/logout', () => { sessionStorage.setItem(SESSION_KEY, 'none'); return { message: 'Logged out' }; }, 200);
get('/auth/validate', () => {
  const user = restoreSession();
  if (!user) throw new HttpError(401, 'Authentication required, please log in.');
  return { valid: true, user };
});
post('/auth/register', ({ body }) => {
  const user = { _id: uid(), fname: body.fname, lname: body.lname, email: body.email, role: body.role ?? 'User' };
  db.users.push(user);
  db.staff.push(person(user)!);
  return { message: 'User registered', user };
});
del('/auth/sessions', () => ({ message: 'All sessions cleared' }));
del('/auth/sessions/:userId', () => ({ message: 'Session cleared' }));

// ─── dashboard ────────────────────────────────────────────────────────────────

get('/api/dashboard', () => ({ user: { displayName: db.currentUser.fname, id: db.currentUser._id } }));
get('/api/dashboard/getOccupancy', () => {
  const rooms = db.rooms.filter((r) => !r.isDeleted);
  const occupied = rooms.filter((r) => r.roomStatus === 'Occupied').length;
  return { total: rooms.length, occupied, rate: rooms.length ? Math.round((occupied / rooms.length) * 100) : 0 };
});
get('/api/dashboard/getCurrentGuests', () => ({ count: db.reservations.filter((r) => r.checkedIn && !r.checkedOut && live(r)).length }));
get('/api/dashboard/getArrivals', () => ({ count: db.reservations.filter((r) => !r.checkedIn && live(r) && sameDay(r.arrivalDate, todayStart())).length }));
get('/api/dashboard/getDepartures', () => ({ count: db.reservations.filter((r) => r.checkedIn && !r.checkedOut && sameDay(r.departureDate, todayStart())).length }));
get('/api/dashboard/getDailyRevenue', () => ({ revenue: earnedOn(iso(todayStart()).slice(0, 10)) }));

get('/api/dashboard/getWeeklyRevenue', () => {
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = iso(todayStart() - (6 - i) * DAY).slice(0, 10);
    return { date, revenue: earnedOn(date) };
  });
  return { days };
});

// ─── reservations ─────────────────────────────────────────────────────────────

const statusOf = (r: Rec) =>
  r.noShow ? 'No-Show' : r.cancelled ? 'Cancelled' : r.checkedOut ? 'Checked Out' : r.checkedIn ? 'Checked In' : 'Confirmed';

get('/api/reservation-list/summary', () => {
  const done = db.reservations.filter((r) => r.checkedOut);
  return {
    totalRevenue: done.reduce((s, r) => s + revenueOf(r), 0),
    todayRevenue: earnedOn(iso(todayStart()).slice(0, 10)),
    pending: db.reservations.filter((r) => !r.checkedIn && !r.cancelled).reduce((s, r) => s + revenueOf(r), 0),
  };
});
get('/api/reservation-list/arrivals-today', () => {
  const due = db.reservations.filter((r) => !r.checkedIn && !r.cancelled && sameDay(r.arrivalDate, todayStart()));
  return { reservations: due.slice(0, 5).map(hydrateReservation), count: due.length };
});

/** What the plan charges for a stay of a room type, with anything that stops it being sold. */
const ratesFor = (plan: Rec, typeId: string) => db.rates.filter((r: Rec) => r.ratePlanId === plan._id && r.roomTypeId === typeId);
function priceOf(plan: Rec, typeId: string, arrival: string, departure: string, adults: number) {
  const type = db.roomDetails.find((t) => t._id === typeId);
  return quoteStay(ratesFor(plan, typeId), plan.isDefault ? type?.price ?? 0 : null, arrival, departure, adults);
}
const packagesOf = (plan: Rec) => db.packages.filter((p: Rec) => db.ratePlanPackages.some((l: Rec) => l.ratePlanId === plan._id && l.packageId === p._id));

get('/api/reservation-list', ({ query }) => {
  const search = query.get('search')?.trim() ?? '';
  const status = query.get('status')?.trim() ?? '';
  let rows = db.reservations.map(hydrateReservation);
  if (status) rows = rows.filter((r) => statusOf(r) === status);
  if (search) rows = rows.filter((r) => includes(`${r.reservationId} ${guestName(r.customerId)}`, search));
  rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const { rows: page, ...meta } = paginate(rows, query, 20);
  return { reservations: page, ...meta };
});

const companyForBooking = (id: string) => {
  const company = find(db.companies, id, 'Company');
  if (!company.active) throw new HttpError(400, `${company.name} is switched off and cannot take new bookings`);
  return company;
};

post('/api/reservation-list', ({ body }) => {
  const guest = db.guests.find((g) => g._id === body.customerId || g.customerId === body.customerId);
  if (!guest) throw new HttpError(404, 'Guest not found with this customerId');
  if (!db.roomDetails.some((t) => t._id === body.roomType)) throw new HttpError(404, 'Room type not found');
  const company = body.companyId ? companyForBooking(body.companyId) : null;
  const plan = db.ratePlans.find((p: Rec) => p._id === (body.ratePlanId || company?.ratePlanId || defaultPlanOf()._id));
  if (!plan) throw new HttpError(404, 'Rate plan not found');
  if (!plan.active) throw new HttpError(409, `The rate plan ${plan.code} is switched off.`);
  const stay = priceOf(plan, body.roomType, body.arrivalDate, body.departureDate, body.numAdults);
  if (stay.violations.length && !body.overrideRestrictions) throw new HttpError(409, stay.violations.map((v) => v.message).join(' '));
  const res = {
    companyId: company?._id ?? null, ratePlanId: plan._id, packageLines: packagesOf(plan).map((p) => ({ ...p })),
    _id: uid(), reservationId: nextCode('R', db.reservations, 'reservationId'), customerId: guest._id,
    numAdults: body.numAdults, numChildren: body.numChildren ?? 0,
    arrivalDate: iso(Date.parse(body.arrivalDate)), departureDate: iso(Date.parse(body.departureDate)),
    daysOfStay: body.daysOfStay ?? nights(body.arrivalDate, body.departureDate), roomType: body.roomType,
    bookingChannel: body.bookingChannel, checkedIn: false, checkedOut: false, cancelled: false,
    earlyCheckIn: false, lateCheckOut: false, noShow: false, room: null,
    createdAt: new Date().toISOString(), modifiedAt: new Date().toISOString(),
  };
  db.reservations.push(res);
  nightRatesOf(res);
  logActivity('reservation_created', `Reservation ${res.reservationId} created for ${guestName(guest)}`, 'reservation', res._id);
  notify('new_reservation', 'New Reservation', `${guestName(guest)} (${res.reservationId})`, '/booking/reservations');
  return { message: 'Reservation created successfully', reservation: hydrateReservation(res) };
});

patch('/api/reservation-list/:id', ({ params, body }) => {
  const r = find(db.reservations, params.id, 'Reservation');
  if (statusOf(r) !== 'Confirmed') throw new HttpError(400, 'Only confirmed reservations can be edited');
  const planChanged = !!body.ratePlanId && body.ratePlanId !== planOf(r)._id;
  const typeChanged = !!body.roomType && body.roomType !== r.roomType;
  const before = { type: r.roomType, plan: planOf(r), arrival: String(r.arrivalDate).slice(0, 10), departure: String(r.departureDate).slice(0, 10), adults: r.numAdults };
  const kept = new Set(Object.keys(nightRatesOf(r)));
  const next = {
    type: body.roomType ?? r.roomType, plan: body.ratePlanId ? db.ratePlans.find((p: Rec) => p._id === body.ratePlanId) : before.plan,
    arrival: (body.arrivalDate ?? before.arrival).slice(0, 10), departure: (body.departureDate ?? before.departure).slice(0, 10), adults: body.numAdults ?? before.adults,
  };
  if (!next.plan) throw new HttpError(404, 'Rate plan not found');
  if (planChanged && !next.plan.active) throw new HttpError(409, `The rate plan ${next.plan.code} is switched off.`);
  if (planChanged || typeChanged || next.arrival !== before.arrival || next.departure !== before.departure) {
    const repriceAll = planChanged || typeChanged;
    const stay = priceOf(next.plan, next.type, next.arrival, next.departure, next.adults);
    const blocking = stay.violations.filter((v) => repriceAll || !(((v.code === 'closed' || v.code === 'no_rate') && kept.has(v.date)) || (v.code === 'closed_to_arrival' && next.arrival === before.arrival) || (v.code === 'closed_to_departure' && next.departure === before.departure)));
    if (blocking.length && !body.overrideRestrictions) throw new HttpError(409, blocking.map((v) => v.message).join(' '));
    if (repriceAll) forgetNights(r);
  }
  if (planChanged) r.packageLines = packagesOf(next.plan).map((p) => ({ ...p }));
  r.ratePlanId = next.plan._id;
  if (body.companyId !== undefined && body.companyId !== (r.companyId ?? null)) r.companyId = body.companyId ? companyForBooking(body.companyId)._id : null;
  for (const k of ['numAdults', 'numChildren', 'roomType', 'bookingChannel', 'customerId'] as const) if (body[k] !== undefined) r[k] = body[k];
  if (body.arrivalDate) r.arrivalDate = iso(Date.parse(body.arrivalDate));
  if (body.departureDate) r.departureDate = iso(Date.parse(body.departureDate));
  r.daysOfStay = nights(r.arrivalDate, r.departureDate);
  nightRatesOf(r);
  r.modifiedAt = new Date().toISOString();
  return { message: 'Reservation updated successfully', reservation: hydrateReservation(r) };
});

const freeRoom = (r: Rec) => {
  const room = r.room ? db.rooms.find((x) => x._id === r.room) : null;
  if (room && room.currentReservation === r._id) { room.roomStatus = 'Vacant'; room.currentReservation = null; }
};

put('/api/reservation-list/:id', ({ params }) => {
  const r = find(db.reservations, params.id, 'Reservation');
  r.cancelled = true;
  freeRoom(r);
  logActivity('reservation_cancelled', `Reservation ${r.reservationId} cancelled`, 'reservation', r._id);
  return { message: 'Reservation cancelled successfully' };
});

put('/api/reservation-list/:id/extend', ({ params, body }) => {
  const r = find(db.reservations, params.id, 'Reservation');
  if (r.cancelled || r.checkedOut) throw new HttpError(400, 'Cannot extend a cancelled or checked-out reservation');
  const days = nights(r.arrivalDate, body.departureDate);
  if (Date.parse(body.departureDate) <= Date.parse(r.arrivalDate)) throw new HttpError(400, 'Departure must be after arrival');
  // Only the nights being added are checked; the stay already sold keeps what it was sold under.
  const oldDeparture = String(r.departureDate).slice(0, 10);
  const added = priceOf(planOf(r), r.roomType, String(r.arrivalDate), body.departureDate, r.numAdults).violations
    .filter((v) => !(v.code === 'closed_to_arrival' || v.code === 'min_los' || ((v.code === 'closed' || v.code === 'no_rate') && v.date < oldDeparture)));
  if (added.length && !body.overrideRestrictions) throw new HttpError(409, added.map((v) => v.message).join(' '));
  r.departureDate = iso(Date.parse(body.departureDate));
  r.daysOfStay = days;
  nightRatesOf(r);
  notify('extended', 'Stay Extended', `${r.reservationId} extended to ${String(r.departureDate).slice(0, 10)}`, '/booking/reservations');
  return { message: 'Reservation extended successfully', reservation: hydrateReservation(r) };
});

put('/api/reservation-list/:id/check-in', ({ params, body }) => {
  const r = find(db.reservations, params.id, 'Reservation');
  const room = find(db.rooms, body.roomId, 'Room');
  r.checkedIn = true;
  r.room = room._id;
  room.roomStatus = 'Occupied';
  room.currentReservation = r._id;
  const g = db.guests.find((x) => x._id === r.customerId) ?? null;
  logActivity('check_in', `${guestName(g)} checked into Room #${room.roomNumber} (${r.reservationId})`, 'reservation', r._id);
  notify('check_in', 'Guest Checked In', `${guestName(g)} (${r.reservationId}) checked into Room #${room.roomNumber}`, '/guests/check-in-out');
  return { message: 'Checked in successfully', reservation: hydrateReservation(r) };
});

put('/api/reservation-list/:id/check-out', ({ params }) => {
  const r = find(db.reservations, params.id, 'Reservation');
  r.checkedOut = true;
  const room = r.room ? db.rooms.find((x) => x._id === r.room) : null;
  freeRoom(r);
  if (room) {
    db.housekeeping.push({
      _id: uid(), type: 'Cleaning', description: 'Full room cleaning after checkout.', status: 'Pending',
      priority: 'High', category: 'Housekeeping', assignedTo: null, roomId: room._id,
      createdDate: new Date().toISOString(), dueDate: new Date(Date.now() + DAY).toISOString(), completedDate: null,
    });
  }
  const g = db.guests.find((x) => x._id === r.customerId) ?? null;
  logActivity('check_out', `${guestName(g)} (${r.reservationId}) checked out`, 'reservation', r._id);
  return { message: 'Checked out successfully' };
});

patch('/api/reservation-list/:id/flags', ({ params, body }) => {
  const r = find(db.reservations, params.id, 'Reservation');
  if (body.earlyCheckIn !== undefined) r.earlyCheckIn = !!body.earlyCheckIn;
  if (body.lateCheckOut !== undefined) r.lateCheckOut = !!body.lateCheckOut;
  return { message: 'Flags updated', reservation: hydrateReservation(r) };
});

patch('/api/reservation-list/:id/no-show', ({ params }) => {
  const r = find(db.reservations, params.id, 'Reservation');
  r.noShow = true;
  freeRoom(r);
  logActivity('reservation_cancelled', `Reservation ${r.reservationId} marked as no-show`, 'reservation', r._id);
  return { message: 'Marked as no-show', reservation: hydrateReservation(r) };
});

get('/api/reservation-list/scan/:code', ({ params }) => {
  const r = db.reservations.find((x) => x.reservationId === params.code || x._id === params.code);
  if (!r) throw new HttpError(404, 'Reservation not found');
  const vacantRooms = db.rooms.filter((x) => !x.isDeleted && x.roomStatus === 'Vacant' && x.roomType === r.roomType).map(hydrateRoom);
  return { reservation: hydrateReservation(r), vacantRooms };
});

get('/api/calendar', ({ query }) => {
  const start = Date.parse(query.get('start') ?? '');
  const end = Date.parse(query.get('end') ?? '');
  if (Number.isNaN(start) || Number.isNaN(end)) throw new HttpError(400, 'start and end query params required');
  const typeOf = (id: string) => { const t = db.roomDetails.find((x) => x._id === id); return t ? { _id: t._id, name: t.name } : null; };
  const overlapping = db.reservations.filter((r) => !r.cancelled && !r.noShow && Date.parse(r.arrivalDate) < end && Date.parse(r.departureDate) > start);
  const shape = (r: Rec) => {
    const g = db.guests.find((x) => x._id === r.customerId);
    return {
      _id: r._id, reservationId: r.reservationId, customerId: g ? { firstName: g.firstName, lastName: g.lastName } : null,
      roomType: typeOf(r.roomType), arrivalDate: r.arrivalDate, departureDate: r.departureDate,
      checkedIn: r.checkedIn, checkedOut: r.checkedOut,
    };
  };
  return {
    rooms: db.rooms.filter((r) => !r.isDeleted).sort((a, b) => a.roomNumber - b.roomNumber).map((room) => ({
      _id: room._id, roomNumber: room.roomNumber, roomType: typeOf(room.roomType), roomStatus: room.roomStatus,
      reservations: overlapping.filter((r) => r.room === room._id).map(shape),
    })),
    unassigned: overlapping.filter((r) => !r.room && !r.checkedOut).map(shape),
  };
});

// ─── rooms & room types ───────────────────────────────────────────────────────

get('/api/room-rack', () => ({ rooms: db.rooms.filter((r) => !r.isDeleted).sort((a, b) => a.roomNumber - b.roomNumber).map(hydrateRoom) }));
get('/api/room-types', () => ({ roomDetails: db.roomDetails }));
post('/api/room-rack', ({ body }) => {
  if (db.rooms.some((r) => !r.isDeleted && r.roomNumber === Number(body.roomNumber))) throw new HttpError(400, 'Room number already exists');
  const room = { _id: uid(), roomNumber: Number(body.roomNumber), roomType: body.roomType, roomStatus: body.roomStatus ?? 'Vacant', isDeleted: false, housekeeping: null, currentReservation: null };
  db.rooms.push(room);
  return { message: 'Room created successfully', room: hydrateRoom(room) };
});
put('/api/room-rack/:id', ({ params, body }) => {
  const room = find(db.rooms, params.id, 'Room');
  for (const k of ['roomNumber', 'roomType', 'roomStatus'] as const) if (body[k] !== undefined) room[k] = k === 'roomNumber' ? Number(body[k]) : body[k];
  return { message: 'Room updated successfully', room: hydrateRoom(room) };
});
del('/api/room-rack/:id', ({ params }) => { find(db.rooms, params.id, 'Room').isDeleted = true; return { message: 'Room deleted successfully' }; });

get('/api/room-detail', () => ({ roomDetails: db.roomDetails }));
post('/api/room-detail', ({ body }) => {
  const roomDetail = { _id: uid(), name: body.name, description: body.description ?? '', price: Number(body.price) };
  db.roomDetails.push(roomDetail);
  return { message: 'Room type created successfully', roomDetail };
});
put('/api/room-detail/:id', ({ params, body }) => {
  const t = find(db.roomDetails, params.id, 'Room type');
  Object.assign(t, { name: body.name ?? t.name, description: body.description ?? t.description, price: body.price !== undefined ? Number(body.price) : t.price });
  return { message: 'Room type updated successfully', roomDetail: t };
});
del('/api/room-detail/:id', ({ params }) => {
  if (db.rooms.some((r) => !r.isDeleted && r.roomType === params.id)) throw new HttpError(400, 'Room type is still assigned to rooms');
  db.roomDetails.splice(db.roomDetails.indexOf(find(db.roomDetails, params.id, 'Room type')), 1);
  return { message: 'Room type deleted successfully' };
});

// ─── guests ───────────────────────────────────────────────────────────────────

get('/api/guests/check-duplicates', ({ query }) => {
  const [fn, ln, id] = ['firstName', 'lastName', 'identification'].map((k) => (query.get(k) ?? '').trim().toLowerCase());
  const duplicates = db.guests.filter((g) => !g.isDeleted && ((id && g.identification.toLowerCase() === id) || (fn && ln && g.firstName.toLowerCase() === fn && g.lastName.toLowerCase() === ln)));
  return { duplicates };
});
get('/api/guests', ({ query }) => {
  const search = query.get('search')?.trim() ?? '';
  let rows = db.guests.filter((g) => !g.isDeleted);
  if (search) rows = rows.filter((g) => includes(`${g.customerId} ${g.firstName} ${g.lastName} ${g.email} ${g.phone}`, search));
  const { rows: page, ...meta } = paginate(rows, query, 20);
  return { guests: page, ...meta };
});
get('/api/guests/:id/reservations', ({ params }) => ({
  reservations: db.reservations.filter((r) => r.customerId === params.id).map(hydrateReservation),
}));
post('/api/guests', ({ body }) => {
  const guest = { ...body, _id: uid(), customerId: nextCode('C', db.guests, 'customerId'), notes: body.notes ?? '', isDeleted: false, documents: [] };
  db.guests.push(guest);
  return { message: 'Guest created successfully', guest };
});
put('/api/guests/:id', ({ params, body }) => {
  const guest = find(db.guests, params.id, 'Guest');
  Object.assign(guest, body, { _id: guest._id, customerId: guest.customerId, documents: guest.documents });
  return { message: 'Guest updated successfully', guest };
});
del('/api/guests/:id', ({ params }) => { find(db.guests, params.id, 'Guest').isDeleted = true; return { message: 'Guest deleted successfully' }; });
post('/api/guests/:id/documents', ({ params, form }) => {
  const guest = find(db.guests, params.id, 'Guest');
  const file = form?.get('document');
  if (!(file instanceof File)) throw new HttpError(400, 'No file uploaded');
  guest.documents.push({ _id: uid(), filename: file.name, originalName: file.name, uploadedAt: new Date().toISOString() });
  return { message: 'Document uploaded', guest };
}, 200);
const demoCards = new Map<string, Rec[]>();
const cardsOf = (guestId: string): Rec[] => {
  find(db.guests, guestId, 'Guest');
  const list = demoCards.get(guestId) ?? [];
  demoCards.set(guestId, list);
  return list;
};
get('/api/guests/:id/cards', ({ params }) => ({ cards: cardsOf(params.id) }));
post('/api/guests/:id/cards', ({ params, body }) => {
  const list = cardsOf(params.id);
  const brand = String(body.brand ?? ''), last4 = String(body.last4 ?? '').trim(), holderName = String(body.holderName ?? '').trim();
  const expiryMonth = Number(body.expiryMonth), expiryYear = Number(body.expiryYear);
  if (!holderName) throw new HttpError(400, 'Enter the name on the card (up to 80 characters).');
  if (!/^\d{4}$/.test(last4)) throw new HttpError(400, 'Enter only the last 4 digits of the card. Full card numbers are never stored.');
  const now = new Date();
  if (expiryYear < now.getFullYear() || (expiryYear === now.getFullYear() && expiryMonth < now.getMonth() + 1)) throw new HttpError(400, 'That card has expired.');
  if (list.length >= 5) throw new HttpError(400, 'A guest can have at most 5 saved cards. Remove one first.');
  if (list.some((c) => c.brand === brand && c.last4 === last4 && c.expiryMonth === expiryMonth && c.expiryYear === expiryYear)) throw new HttpError(409, 'That card is already saved for this guest.');
  const card = { _id: uid(), guestId: params.id, holderName, brand, last4, expiryMonth, expiryYear, isDefault: list.length === 0 };
  list.push(card);
  return { card };
});
put('/api/guests/:id/cards/:cardId/default', ({ params }) => {
  const list = cardsOf(params.id);
  find(list, params.cardId, 'Card');
  for (const c of list) c.isDefault = c._id === params.cardId;
  return { cards: [...list].sort((a, b) => Number(b.isDefault) - Number(a.isDefault)) };
});
del('/api/guests/:id/cards/:cardId', ({ params }) => {
  const list = cardsOf(params.id);
  const i = list.findIndex((c) => c._id === params.cardId);
  if (i < 0) throw new HttpError(404, 'Card not found');
  const [gone] = list.splice(i, 1);
  if (gone.isDefault && list[0]) list[0].isDefault = true;
  return { message: 'Card removed' };
});
del('/api/guests/:id/documents/:docId', ({ params }) => {
  const guest = find(db.guests, params.id, 'Guest');
  guest.documents = guest.documents.filter((d: Rec) => d._id !== params.docId);
  return { message: 'Document deleted' };
});

// ─── housekeeping ─────────────────────────────────────────────────────────────

get('/api/housekeeping', ({ query }) => {
  const category = query.get('category');
  return { tasks: db.housekeeping.filter((t) => !category || (t.category ?? 'Housekeeping') === category).map(hydrateTask) };
});
post('/api/housekeeping', ({ body }) => {
  const task = { _id: uid(), status: 'Pending', category: 'Housekeeping', assignedTo: null, dueDate: null, completedDate: null, ...body, createdDate: new Date().toISOString() };
  db.housekeeping.push(task);
  return { message: 'Task created successfully', task: hydrateTask(task) };
});
put('/api/housekeeping/:id', ({ params, body }) => {
  const task = find(db.housekeeping, params.id, 'Task');
  Object.assign(task, body, { _id: task._id });
  task.completedDate = task.status === 'Completed' ? task.completedDate ?? new Date().toISOString() : null;
  return { message: 'Task updated successfully', task: hydrateTask(task) };
});
del('/api/housekeeping/:id', ({ params }) => {
  db.housekeeping.splice(db.housekeeping.indexOf(find(db.housekeeping, params.id, 'Task')), 1);
  return { message: 'Task deleted successfully' };
});

// ─── inventory ────────────────────────────────────────────────────────────────

get('/api/inventory/summary', () => {
  const level = (i: Rec) => (i.amount <= 10 ? 'critical' : i.amount <= 30 ? 'low' : 'inStock');
  return {
    total: db.inventory.length,
    critical: db.inventory.filter((i) => level(i) === 'critical').length,
    low: db.inventory.filter((i) => level(i) === 'low').length,
    inStock: db.inventory.filter((i) => level(i) === 'inStock').length,
    types: [...new Set<string>(db.inventory.map((i) => i.type))].sort(),
  };
});

get('/api/inventory', ({ query }) => {
  const search = query.get('search')?.trim() ?? '';
  const type = query.get('type') ?? '';
  let rows = db.inventory.filter((i) => (!type || i.type === type) && (!search || includes(`${i.code} ${i.name} ${i.description}`, search)));
  rows = [...rows].sort((a, b) => a.code.localeCompare(b.code));
  const { rows: page, ...meta } = paginate(rows, query, 20);
  return { inventory: page, ...meta };
});
post('/api/inventory', ({ body }) => {
  const inventory = { ...body, _id: uid() };
  db.inventory.push(inventory);
  return { message: 'Inventory item created successfully', inventory };
});
put('/api/inventory/:id', ({ params, body }) => {
  const inventory = find(db.inventory, params.id, 'Inventory item');
  Object.assign(inventory, body, { _id: inventory._id });
  return { message: 'Inventory item updated successfully', inventory };
});
del('/api/inventory/:id', ({ params }) => {
  db.inventory.splice(db.inventory.indexOf(find(db.inventory, params.id, 'Inventory item')), 1);
  return { message: 'Inventory item deleted successfully' };
});

// ─── users & staff ────────────────────────────────────────────────────────────

get('/api/users', () => ({ users: db.users }));
get('/api/staff', () => ({ staff: db.users.map((u) => person(u)) }));
post('/api/users', ({ body }) => {
  if (db.users.some((u) => u.email === body.email)) throw new HttpError(422, 'User with this email already exists');
  const user = { _id: uid(), fname: body.fname, lname: body.lname, email: body.email, role: body.role ?? 'User' };
  db.users.push(user);
  return { message: 'User created successfully', user };
});
put('/api/users/:id', ({ params, body }) => {
  const user = find(db.users, params.id, 'User');
  Object.assign(user, { fname: body.fname ?? user.fname, lname: body.lname ?? user.lname, email: body.email ?? user.email, role: body.role ?? user.role });
  return { message: 'User updated successfully', user };
});
del('/api/users/:id', ({ params }) => {
  if (params.id === db.currentUser._id) throw new HttpError(400, 'You cannot delete your own account');
  db.users.splice(db.users.indexOf(find(db.users, params.id, 'User')), 1);
  return { message: 'User deleted successfully' };
});

// ─── notifications ────────────────────────────────────────────────────────────

get('/api/notifications', () => ({ notifications: db.notifications }));
put('/api/notifications/read-all', () => { db.notifications.forEach((n) => { n.read = true; }); return { message: 'All notifications marked as read' }; });
put('/api/notifications/:id/read', ({ params }) => { find(db.notifications, params.id, 'Notification').read = true; return { message: 'Notification marked as read' }; });

// ─── folio & invoices ─────────────────────────────────────────────────────────

get('/api/folio', ({ query }) => {
  const id = query.get('reservationId');
  if (!id) throw new HttpError(400, 'reservationId is required');
  const charges = db.folio.filter((c) => c.reservationId === id);
  return { charges, total: charges.reduce((s, c) => s + c.amount, 0) };
});
post('/api/folio', ({ body }) => {
  const charge = {
    _id: uid(), reservationId: body.reservationId, description: body.description, amount: Number(body.amount),
    category: body.category, addedBy: { fname: db.currentUser.fname, lname: db.currentUser.lname }, createdAt: new Date().toISOString(),
  };
  db.folio.push(charge);
  return { charge };
});
del('/api/folio/:id', ({ params }) => {
  db.folio.splice(db.folio.indexOf(find(db.folio, params.id, 'Charge')), 1);
  return { message: 'Charge deleted' };
});

function invoiceFor(reservationId: string): Rec {
  const res = find(db.reservations, reservationId, 'Reservation');
  const type = db.roomDetails.find((t) => t._id === res.roomType);
  let inv = db.invoices.find((i) => i.reservation === res._id);
  if (!inv) {
    inv = {
      _id: uid(), invoiceNumber: `INV-${String(db.invoices.length + 1).padStart(5, '0')}`, reservation: res._id,
      status: 'draft', payments: [], amountPaid: 0, notes: '', createdAt: new Date().toISOString(),
      dueDate: res.departureDate,
    };
    db.invoices.push(inv);
  }
  if (inv.status !== 'void') {
    const packageRows = packageLines(res.packageLines ?? packagesOf(planOf(res)), res.daysOfStay, res.numAdults);
    const lineItems = [
      ...rateGroupsOf(res).map((g) => ({ description: `${type?.name ?? 'Room'} × ${g.nights} night${g.nights !== 1 ? 's' : ''}`, quantity: g.nights, unitPrice: g.rate, total: g.total })),
      ...packageRows.map(({ description, quantity, unitPrice, total }) => ({ description, quantity, unitPrice, total })),
      ...db.folio.filter((c) => c.reservationId === res._id).map((c) => ({ description: `${c.category}: ${c.description}`, quantity: 1, unitPrice: c.amount, total: c.amount })),
    ];
    const subtotal = lineItems.reduce((s, l) => s + l.total, 0);
    const taxAmount = +(subtotal * (db.settings.taxRate / 100)).toFixed(2);
    const roomCharge = roomChargeOf(res);
    const sstRate = db.settings.sstRate ?? 0;
    const taxablePackages = packageRows.filter((l) => l.taxable).reduce((s, l) => s + l.total, 0);
    const sstAmount = +((roomCharge + taxablePackages) * sstRate / 100).toFixed(2);
    const stayer = db.guests.find((g) => g._id === res.customerId);
    const local = ['malaysia', 'malaysian'].includes(String(stayer?.nationality ?? '').trim().toLowerCase());
    const tourismTaxRate = local ? 0 : db.settings.tourismTaxPerNight ?? 0;
    const tourismTaxAmount = +(tourismTaxRate * res.daysOfStay).toFixed(2);
    Object.assign(inv, { lineItems, subtotal, taxRate: db.settings.taxRate, taxAmount, sstRate, sstAmount, tourismTaxRate, tourismTaxAmount, total: +(subtotal + taxAmount + sstAmount + tourismTaxAmount).toFixed(2) });
    inv.balance = +(inv.total - inv.amountPaid).toFixed(2);
  }
  const guest = db.guests.find((g) => g._id === res.customerId) ?? null;
  return { ...inv, reservationId: { ...hydrateReservation(res) }, guestId: guest };
}
get('/api/invoices/reservation/:id', ({ params }) => ({ invoice: invoiceFor(params.id) }));
const invoiceById = (id: string) => find(db.invoices, id, 'Invoice');
// The ledger: every invoice total is rebuilt from its payment rows, as the real server does.
const refundedOf = (inv: Rec, paymentId: string) =>
  inv.payments.filter((p: Rec) => p.kind === 'refund' && p.refundOfId === paymentId).reduce((sum: number, p: Rec) => sum + p.amount, 0);
const settle = (inv: Rec) => {
  inv.amountPaid = +inv.payments.reduce((sum: number, p: Rec) => sum + (p.kind === 'refund' ? -p.amount : p.amount), 0).toFixed(2);
  const out = invoiceFor(inv.reservation);
  inv.status = out.balance <= 0 ? 'paid' : inv.amountPaid > 0 ? 'partial' : inv.sentAt ? 'sent' : 'draft';
};
const recorder = () => ({ fname: db.currentUser.fname, lname: db.currentUser.lname });

post('/api/invoices/:id/payment', ({ params, body }) => {
  const inv = invoiceById(params.id);
  if (inv.status === 'void') throw new HttpError(400, 'Cannot pay a void invoice');
  const method = body.method === 'ewallet' ? 'wallet' : body.method;
  if (!['cash', 'card', 'wallet', 'bank_transfer', 'ota', 'other'].includes(method)) throw new HttpError(400, 'Choose a payment method');
  const amount = Number(body.amount);
  if (!(amount > 0)) throw new HttpError(400, 'Amount must be greater than zero');
  if (method === 'ota') {
    const stay = find(db.reservations, inv.reservation, 'Reservation');
    if (!['Booking.com', 'Agoda'].includes(stay.bookingChannel)) throw new HttpError(400, 'Only a booking made through Booking.com or Agoda can be marked as prepaid by the platform.');
    if (!String(body.reference ?? '').trim()) throw new HttpError(400, `Enter the ${stay.bookingChannel} booking reference.`);
    inv.payments.push({ _id: uid(), method: 'ota', kind: 'payment', amount, reference: body.reference.trim(), isDeposit: false, paidAt: new Date().toISOString(), otaName: stay.bookingChannel, payoutStatus: 'pending', recordedBy: recorder() });
    settle(inv);
    return { invoice: invoiceFor(inv.reservation) };
  }
  if ((method === 'card' || method === 'wallet') && !String(body.approvalCode ?? '').trim()) throw new HttpError(400, 'Enter the approval code printed by the terminal.');
  inv.payments.push({
    _id: uid(), method, kind: 'payment', amount, reference: body.reference ?? '', isDeposit: body.isDeposit === true, paidAt: new Date().toISOString(),
    cardBrand: body.cardBrand ?? null, cardLast4: body.cardLast4 ?? null, approvalCode: body.approvalCode ?? null, walletType: body.walletType ?? null,
    recordedBy: recorder(),
  });
  settle(inv);
  return { invoice: invoiceFor(inv.reservation) };
}, 200);
post('/api/invoices/:id/refund', ({ params, body }) => {
  const inv = invoiceById(params.id);
  const original = inv.payments.find((p: Rec) => p._id === body.paymentId && p.kind === 'payment');
  if (!original) throw new HttpError(404, 'Payment not found on this invoice');
  if (!String(body.reason ?? '').trim()) throw new HttpError(400, 'Give a reason for the refund.');
  const amount = Number(body.amount);
  const left = +(original.amount - refundedOf(inv, original._id)).toFixed(2);
  if (!(amount > 0) || amount > left) throw new HttpError(400, `Only ${left.toFixed(2)} of this payment is left to refund.`);
  inv.payments.push({ ...original, _id: uid(), kind: 'refund', amount, reference: `Refund: ${body.reason}`, refundOfId: original._id, isDeposit: false, paidAt: new Date().toISOString(), recordedBy: recorder() });
  settle(inv);
  return { invoice: invoiceFor(inv.reservation), onlineRefundNeeded: original.method === 'online' };
}, 200);

// ─── payment links, gateways, the guest pay page ─────────────────────────────

const GATEWAYS = [
  { id: 'billplz', label: 'Billplz (FPX & Malaysian wallets)', description: 'Online banking (FPX) and local wallets for guests paying in ringgit.', currencies: ['MYR'], envNames: ['BILLPLZ_API_KEY', 'BILLPLZ_COLLECTION_ID', 'BILLPLZ_X_SIGNATURE_KEY'], configured: true, missing: [], webhookUrl: 'https://your-server.example/api/webhooks/billplz' },
  { id: 'stripe', label: 'Stripe (cards & international)', description: 'Visa, Mastercard, Amex and wallets for foreign guests, in any currency.', currencies: ['any'], envNames: ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'], configured: true, missing: [], webhookUrl: 'https://your-server.example/api/webhooks/stripe' },
  { id: 'sandbox', label: 'Test gateway (no real money)', description: 'For trying the pay-link flow end to end. Nothing is charged.', currencies: ['any'], envNames: ['PAYMENTS_SANDBOX'], configured: true, missing: [], webhookUrl: null },
];
get('/api/payments/providers', () => ({ providers: GATEWAYS }));
// A handful of platform stays arrive prepaid, some already paid out, so the Booking Platforms page has something to show.
const seedPlatformPayments = () => {
  const stays = db.reservations
    .filter((r) => ['Booking.com', 'Agoda'].includes(r.bookingChannel) && !r.cancelled)
    .sort((a, b) => String(a.arrivalDate).localeCompare(String(b.arrivalDate)))
    .slice(0, 8);
  stays.forEach((stay, i) => {
    const inv = invoiceFor(stay._id);
    const paidAt = new Date(Date.parse(stay.arrivalDate) - 4 * 86_400_000).toISOString();
    const received = i < 3;
    inv.payments.push({
      _id: uid(), method: 'ota', kind: 'payment', amount: inv.total, reference: `${stay.bookingChannel === 'Agoda' ? 'AGD' : 'BDC'}-${5000100 + i * 37}`, isDeposit: false, paidAt,
      otaName: stay.bookingChannel, payoutStatus: received ? 'received' : 'pending', payoutReceivedAt: received ? new Date(Date.parse(paidAt) + 6 * 86_400_000).toISOString() : null,
      payoutReference: received ? `MBB-TRF-${88200 + i * 11}` : null, recordedBy: recorder(),
    });
    settle(inv);
  });
};
seedPlatformPayments();
const otaRows = () => db.invoices.flatMap((inv) => inv.payments.filter((p: Rec) => p.method === 'ota').map((p: Rec) => {
  const res = db.reservations.find((r) => r._id === inv.reservation);
  const guest = db.guests.find((g) => g._id === res?.customerId);
  return { paymentId: p._id, invoiceId: inv._id, invoiceNumber: inv.invoiceNumber, reservationCode: res?.reservationId, guestName: guest ? `${guest.firstName} ${guest.lastName}` : '', otaName: p.otaName, reference: p.reference, amount: p.amount, paidAt: p.paidAt, payoutStatus: p.payoutStatus, payoutReference: p.payoutReference ?? null, payoutReceivedAt: p.payoutReceivedAt ?? null };
}));
get('/api/payments/ota-payouts', ({ query }) => {
  const status = query.get('status') ?? 'all';
  const rows = otaRows();
  const totals: Rec = { 'Booking.com': { pending: 0, received: 0 }, Agoda: { pending: 0, received: 0 } };
  for (const r of rows) totals[r.otaName][r.payoutStatus === 'received' ? 'received' : 'pending'] += r.amount;
  return { payouts: rows.filter((r) => status === 'all' || r.payoutStatus === status), totals };
});
put('/api/invoices/:id/payments/:paymentId/payout', ({ params, body }) => {
  const inv = invoiceById(params.id);
  const payment = inv.payments.find((p: Rec) => p._id === params.paymentId);
  if (!payment || payment.method !== 'ota') throw new HttpError(400, 'Only a payment collected by Booking.com or Agoda has a payout.');
  if (payment.payoutStatus === 'received') throw new HttpError(409, 'This payout was already marked as received.');
  Object.assign(payment, { payoutStatus: 'received', payoutReceivedAt: new Date().toISOString(), payoutReference: body.reference || null });
  return { message: 'Payout marked as received', invoice: invoiceFor(inv.reservation) };
});
const emailSender = { name: '', address: '' };
get('/api/settings/email', () => ({
  connected: true, provider: 'resend', from: emailSender.address ? (emailSender.name ? `${emailSender.name} <${emailSender.address}>` : emailSender.address) : 'hotely@your-domain.example',
  missing: [], sender: { ...emailSender }, reminderHours: 24, timeZone: 'Asia/Kuala_Lumpur',
}));
put('/api/settings/email-sender', ({ body }) => {
  const name = String(body.name ?? '').trim(), address = String(body.address ?? '').trim();
  if (address && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new HttpError(400, 'Enter a valid sender email address.');
  if (/[<>",;]/.test(name)) throw new HttpError(400, 'The sender name cannot contain < > " , ; or line breaks.');
  if (!address && name) throw new HttpError(400, 'Enter the sender address too, or clear the name.');
  emailSender.name = name; emailSender.address = address;
  return { connected: true, provider: 'resend', from: address ? (name ? `${name} <${address}>` : address) : 'hotely@your-domain.example', missing: [], sender: { ...emailSender }, reminderHours: 24, timeZone: 'Asia/Kuala_Lumpur' };
});

const COMMON_TOKENS = [
  ['guest.firstName', "The guest's first name"], ['guest.lastName', "The guest's last name"], ['hotel.name', 'Hotel name'], ['hotel.address', 'Hotel address'],
  ['hotel.phone', 'Hotel phone number'], ['hotel.email', 'Hotel email address'], ['hotel.checkInTime', 'Check-in time'], ['hotel.checkOutTime', 'Check-out time'],
  ['hotel.enquiries', 'A line giving the hotel phone and email'],
];
const STAY_TOKENS = [['reservation.id', 'Reservation number'], ['reservation.room', 'Room type booked'], ['reservation.checkIn', 'Arrival date'], ['reservation.checkOut', 'Departure date'], ['reservation.nights', 'Number of nights']];
const tokens = (extra: string[][] = [], stay = true) => [...COMMON_TOKENS, ...(stay ? STAY_TOKENS : []), ...extra].map(([token, description]) => ({ token, description }));
const SIGN = 'Warm regards,\n{{hotel.name}}';
const BUILT_IN = [
  { key: 'booking_confirmation', name: 'Booking confirmation', when: 'When a reservation is made', tokens: tokens(), blocks: ['badge', 'details'], subject: 'Booking Confirmed – {{reservation.id}} · {{hotel.name}}', body: `Dear {{guest.firstName}},\n\nYour booking has been confirmed. Please save this email as your booking reference.\n\n{{badge}}\n\n{{details}}\n\nCheck-in is from {{hotel.checkInTime}} and check-out is by {{hotel.checkOutTime}}.\n\n{{hotel.enquiries}}\n\n${SIGN}` },
  { key: 'check_in', name: 'Check-in welcome', when: 'When a guest is checked in', tokens: tokens([['room.number', 'Room number the guest was given']]), blocks: ['badge', 'details'], subject: "Welcome! You're checked in – Room {{room.number}}", body: `Dear {{guest.firstName}},\n\nYou have successfully checked in. Enjoy your stay!\n\n{{badge}}\n\n{{details}}\n\nCheck-out is by {{hotel.checkOutTime}}.\n\n${SIGN}` },
  { key: 'check_out', name: 'Check-out summary', when: 'When a guest is checked out', tokens: tokens([['stay.total', 'Total charged for the stay']]), blocks: ['badge', 'details'], subject: 'Thank you for staying with us – {{hotel.name}}', body: `Dear {{guest.firstName}},\n\nThank you for your stay! We hope you had a wonderful experience.\n\n{{badge}}\n\n{{details}}\n\n${SIGN}` },
  { key: 'invoice', name: 'Invoice', when: 'When staff send an invoice', tokens: tokens([['invoice.number', 'Invoice number'], ['invoice.total', 'Invoice total'], ['invoice.balance', 'Balance still to pay']], false), blocks: ['details', 'paymentInfo'], subject: 'Invoice {{invoice.number}} – {{hotel.name}}', body: `Dear {{guest.firstName}},\n\nPlease find your invoice attached to this email.\n\n{{details}}\n\n{{paymentInfo}}\n\n${SIGN}` },
  { key: 'pay_link', name: 'Pay link', when: 'When staff email a guest a link to pay', tokens: tokens([['link.what', '"deposit" or "balance"'], ['link.amount', 'Amount the link asks for'], ['link.url', 'The payment address'], ['link.intro', 'A sentence asking for the deposit or balance'], ['link.note', 'How paying works']]), blocks: ['details', 'button'], subject: 'Pay your {{link.what}} of {{link.amount}} – {{reservation.id}} · {{hotel.name}}', body: `Dear {{guest.firstName}},\n\n{{link.intro}}\n\n{{details}}\n\n{{button}}\n\n${SIGN}` },
  { key: 'pay_link_reminder', name: 'Pay link reminder', when: 'Once, shortly before an unpaid link expires', tokens: tokens([['link.what', '"deposit" or "balance"'], ['link.amount', 'Amount the link asks for'], ['link.expires', 'When the link stops working'], ['link.url', 'The payment address'], ['link.intro', 'A sentence asking for the deposit or balance'], ['link.note', 'How paying works']]), blocks: ['details', 'button'], subject: 'Reminder: pay your {{link.what}} of {{link.amount}} by {{link.expires}}', body: `Dear {{guest.firstName}},\n\n{{link.intro}}\n\n{{details}}\n\n{{button}}\n\n${SIGN}` },
  { key: 'payment_receipt', name: 'Payment receipt', when: 'After each payment at the desk or online', tokens: tokens([['receipt.number', 'Receipt number'], ['receipt.title', '"Receipt" or "Deposit received, receipt"'], ['receipt.intro', 'A thank-you sentence'], ['receipt.note', 'What happens next'], ['payment.amount', 'Amount paid'], ['payment.method', 'How they paid']]), blocks: ['badge', 'details'], subject: '{{receipt.title}} {{receipt.number}} – {{hotel.name}}', body: `Dear {{guest.firstName}},\n\n{{receipt.intro}}\n\n{{badge}}\n\n{{details}}\n\n{{receipt.note}}\n\n${SIGN}` },
  { key: 'refund_notice', name: 'Refund notice', when: 'When a payment is refunded', tokens: tokens([['refund.amount', 'Amount refunded'], ['refund.destination', 'How and when the money arrives']]), blocks: ['badge', 'details'], subject: 'Refund of {{refund.amount}} – {{hotel.name}}', body: `Dear {{guest.firstName}},\n\nWe have refunded **{{refund.amount}}** on your booking {{reservation.id}}.\n\n{{badge}}\n\n{{details}}\n\n{{refund.destination}}\n\n${SIGN}` },
  { key: 'cancellation_notice', name: 'Cancellation notice', when: 'When a booking with a deposit is cancelled', tokens: tokens([['deposit.outcome', 'What became of the deposit']]), blocks: ['badge', 'details'], subject: 'Booking {{reservation.id}} cancelled – {{hotel.name}}', body: `Dear {{guest.firstName}},\n\nYour booking **{{reservation.id}}** has been cancelled.\n\n{{badge}}\n\n{{details}}\n\n{{deposit.outcome}}\n\n${SIGN}` },
];
type DemoTemplate = { key: string; name: string; subject: string; body: string; enabled: boolean };
const edits = new Map<string, DemoTemplate>();
const customs: DemoTemplate[] = [];
const CUSTOM_START = { subject: 'A message from {{hotel.name}}', body: `Dear {{guest.firstName}},\n\nWrite your message here.\n\n{{details}}\n\n${SIGN}` };
const shapeTemplate = (t: (typeof BUILT_IN)[number]) => {
  const e = edits.get(t.key);
  return { key: t.key, kind: 'builtin' as const, name: t.name, when: t.when, subject: e?.subject ?? t.subject, body: e?.body ?? t.body, enabled: e?.enabled ?? true,
    customized: e !== undefined && (e.subject !== t.subject || e.body !== t.body), tokens: t.tokens, blocks: t.blocks, defaults: { subject: t.subject, body: t.body } };
};
const shapeCustom = (c: DemoTemplate) => ({ ...c, kind: 'custom' as const, when: 'Sent by staff from a reservation', customized: false, tokens: tokens(), blocks: ['details'], defaults: CUSTOM_START });
const allowedFor = (key: string) => {
  const built = BUILT_IN.find((t) => t.key === key);
  if (built) return [...built.tokens.map((x) => x.token), ...built.blocks];
  if (/^custom-/.test(key)) return [...tokens().map((x) => x.token), 'details'];
  throw new HttpError(404, 'That email template does not exist.');
};
const checkWording = (key: string, subject: unknown, body: unknown) => {
  const sub = String(subject ?? '').trim(), text = String(body ?? '').trim();
  if (!sub) throw new HttpError(400, 'The subject cannot be empty.');
  if (!text) throw new HttpError(400, 'The message cannot be empty.');
  const allowed = allowedFor(key);
  const bad = [...new Set([...`${sub} ${text}`.matchAll(/\{\{\s*([A-Za-z][\w.]*)\s*\}\}/g)].map((m) => m[1]))].filter((t) => !allowed.includes(t));
  if (bad.length) throw new HttpError(400, `${bad.map((t) => `{{${t}}}`).join(', ')} ${bad.length > 1 ? 'are not placeholders' : 'is not a placeholder'} this email can use.`);
  return { subject: sub, body: text };
};
get('/api/email-templates', () => ({
  templates: [...BUILT_IN.map(shapeTemplate), ...customs.map(shapeCustom)],
  starter: { ...shapeCustom({ key: 'custom-00000000', name: '', enabled: true, ...CUSTOM_START }) },
}));
get('/api/email-templates/sendable', () => ({ templates: customs.filter((c) => c.enabled).map(({ key, name, subject }) => ({ key, name, subject })) }));
post('/api/email-templates', ({ body }) => {
  const name = String(body.name ?? '').trim();
  if (!name) throw new HttpError(400, 'The name cannot be empty.');
  const c: DemoTemplate = { key: `custom-${uid().replace(/[^a-z0-9]/gi, '').toLowerCase().padEnd(8, '0').slice(0, 8)}`, name, enabled: true, ...checkWording('custom-00000000', body.subject, body.body) };
  customs.push(c);
  return { template: shapeCustom(c) };
});
put('/api/email-templates/:key', ({ params, body }) => {
  const wording = checkWording(params.key, body.subject, body.body);
  const custom = customs.find((c) => c.key === params.key);
  if (custom) { Object.assign(custom, wording, { name: String(body.name ?? custom.name).trim() || custom.name, enabled: body.enabled ?? custom.enabled }); return { template: shapeCustom(custom) }; }
  const built = BUILT_IN.find((t) => t.key === params.key);
  if (!built) throw new HttpError(404, 'That email template does not exist.');
  edits.set(built.key, { key: built.key, name: built.name, enabled: body.enabled ?? edits.get(built.key)?.enabled ?? true, ...wording });
  return { template: shapeTemplate(built) };
});
del('/api/email-templates/:key', ({ params }) => {
  const i = customs.findIndex((c) => c.key === params.key);
  if (i >= 0) { customs.splice(i, 1); return { deleted: true }; }
  if (!BUILT_IN.some((t) => t.key === params.key)) throw new HttpError(404, 'That email template does not exist.');
  edits.delete(params.key);
  return { reset: true };
});
const SAMPLE: Record<string, string> = {
  'guest.firstName': 'Aisha', 'guest.lastName': 'Rahman', 'hotel.name': 'Hotely', 'hotel.address': '28 Jalan Sultan Ismail, Kuala Lumpur', 'hotel.phone': '+603 2161 8800',
  'hotel.email': 'reservations@hotely.example', 'hotel.checkInTime': '14:00', 'hotel.checkOutTime': '11:00', 'hotel.enquiries': 'For enquiries, call +603 2161 8800.',
  'reservation.id': 'R0042', 'reservation.room': 'Deluxe', 'reservation.checkIn': 'Tue, 12 Jan 2027', 'reservation.checkOut': 'Thu, 14 Jan 2027', 'reservation.nights': '2',
  'room.number': '204', 'stay.total': 'RM378.00', 'invoice.number': 'INV-0042', 'invoice.total': 'RM400.00', 'invoice.balance': 'RM280.00', 'link.amount': 'RM120.00', 'link.what': 'deposit',
  'link.url': 'https://hotel.example/pay/sample', 'link.expires': '8 Jan 2027, 6:00 pm', 'link.intro': 'To secure your booking, please pay the deposit of RM120.00.', 'receipt.number': 'RCP-9F1C2A7E',
  'receipt.title': 'Deposit received, receipt', 'receipt.intro': 'Thank you. We have received your deposit.', 'receipt.note': 'The rest is due by check-out.', 'payment.amount': 'RM120.00',
  'payment.method': 'Visa ending 4421', 'refund.amount': 'RM40.00', 'refund.destination': 'It is going back to your Visa ending 4421.', 'deposit.outcome': 'Your deposit has been refunded.',
};
const BLOCK_SAMPLE: Record<string, string> = {
  badge: '<p style="margin:0 0 12px"><span style="background:#16a34a;color:#fff;font-size:11px;font-weight:700;padding:3px 10px;border-radius:99px">CONFIRMED</span></p>',
  details: '<table style="width:100%;border-collapse:collapse;font-size:14px;margin:0 0 16px"><tr><td style="padding:6px 0;color:#6b7280">Reservation</td><td><b>R0042</b></td></tr><tr><td style="padding:6px 0;color:#6b7280">Room</td><td>Deluxe</td></tr><tr><td style="padding:6px 0;color:#6b7280">Nights</td><td>2</td></tr></table>',
  paymentInfo: '', button: '<p><a href="#" style="background:#1d4ed8;color:#fff;padding:12px 24px;border-radius:6px;text-decoration:none;display:inline-block">Pay RM120.00</a></p>',
};
const escHtml = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
post('/api/email-templates/:key/preview', ({ params, body }) => {
  const { subject, body: text } = checkWording(params.key, body.subject, body.body);
  const fill = (x: string, esc: boolean) => x.replace(/\{\{\s*([A-Za-z][\w.]*)\s*\}\}/g, (_, t) => (esc ? escHtml(SAMPLE[t] ?? '') : SAMPLE[t] ?? ''));
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => {
    const alone = p.match(/^\{\{\s*([A-Za-z]\w*)\s*\}\}$/);
    if (alone && alone[1] in BLOCK_SAMPLE) return BLOCK_SAMPLE[alone[1]];
    return `<p style="margin:0 0 16px;font-size:15px;color:#374151;line-height:1.6">${fill(p, true).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>')}</p>`;
  });
  const html = `<!doctype html><body style="margin:0;background:#f3f4f6;font-family:Arial,sans-serif"><div style="max-width:560px;margin:24px auto;background:#fff;border-radius:8px;overflow:hidden"><div style="background:#1d4ed8;color:#fff;padding:20px 28px;font-size:18px;font-weight:700">Hotely</div><div style="padding:28px">${paragraphs.join('')}</div><div style="padding:16px 28px;font-size:12px;color:#9ca3af;border-top:1px solid #e5e7eb">Hotely · 28 Jalan Sultan Ismail, Kuala Lumpur</div></div></body>`;
  return { subject: fill(subject, false).replace(/\s+/g, ' '), html };
}, 200);
post('/api/reservation-list/:id/send-email', ({ params, body }) => {
  const c = customs.find((x) => x.key === body.templateKey);
  if (!c) throw new HttpError(/^custom-/.test(String(body.templateKey)) ? 404 : 400, /^custom-/.test(String(body.templateKey)) ? 'That email template does not exist.' : 'Choose one of your own email templates. The built-in emails are sent automatically.');
  const r = find(db.reservations, params.id, 'Reservation');
  const guest = db.guests.find((g) => g._id === r.customerId);
  if (!guest?.email) throw new HttpError(400, 'This guest has no email address.');
  return { message: `Sent "${c.name}" to ${guest.email}.` };
}, 200);
post('/api/settings/email/test', ({ body }) => {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(body.to ?? '').trim())) throw new HttpError(400, 'Enter a valid email address.');
  return { message: `Test email sent to ${String(body.to).trim()}.` };
}, 200);
get('/api/channels', () => ({
  platforms: [
    { id: 'booking-com', name: 'Booking.com', connected: false, missing: ['BOOKINGCOM_HOTEL_ID', 'CHANNEL_WEBHOOK_SECRET'], envNames: ['BOOKINGCOM_HOTEL_ID', 'CHANNEL_WEBHOOK_SECRET'], propertyLabel: 'Hotel ID', bookingsUrl: 'https://your-server.example/api/channels/booking-com/bookings', imported: 0, needsAttention: 0, lastReceivedAt: null },
    { id: 'agoda', name: 'Agoda', connected: false, missing: ['AGODA_PROPERTY_ID', 'CHANNEL_WEBHOOK_SECRET'], envNames: ['AGODA_PROPERTY_ID', 'CHANNEL_WEBHOOK_SECRET'], propertyLabel: 'Property ID', bookingsUrl: 'https://your-server.example/api/channels/agoda/bookings', imported: 0, needsAttention: 0, lastReceivedAt: null },
  ],
  recent: [],
}));
get('/api/payments/available', () => ({
  currency: db.settings.currency, currencySymbol: db.settings.currencySymbol,
  providers: GATEWAYS.filter((g) => g.configured).map(({ id, label, description }) => ({ id, label, description })),
}));
post('/api/invoices/:id/pay-now', ({ params, body }) => {
  const inv = invoiceById(params.id);
  if (!GATEWAYS.some((g) => g.id === body.provider && g.configured)) throw new HttpError(400, 'That payment option is not available.');
  const out = invoiceFor(inv.reservation);
  const amount = Number(body.amount);
  if (inv.status === 'void' || out.balance <= 0) throw new HttpError(400, 'This invoice has nothing left to pay.');
  if (!(amount > 0) || amount > out.balance) throw new HttpError(400, 'Choose an amount between 0 and the balance.');
  const link = { _id: uid(), token: uid().replace(/-/g, '') + uid().replace(/-/g, ''), invoiceId: inv._id, amount, isDeposit: body.deposit === true, status: 'pending', provider: body.provider, providerRef: `sbx_${uid().slice(0, 8)}`, sentTo: null, expiresAt: new Date(Date.now() + 3600_000).toISOString(), paidAt: null };
  db.paymentLinks.push(link);
  return { url: `${location.origin}/pay/${link.token}?return=1&sandbox=${link.providerRef}`, link: linkOut(link) };
});

// Receipts: the demo keeps the picked file in the page, since there is no server to store it.
post('/api/invoices/:id/payments/:paymentId/receipt', ({ params, form }) => {
  const inv = invoiceById(params.id);
  const payment = inv.payments.find((p: Rec) => p._id === params.paymentId);
  if (!payment) throw new HttpError(404, 'Payment not found');
  if (payment.kind !== 'payment') throw new HttpError(400, 'Receipts belong to payments, not refunds.');
  const file = form?.get('receipt');
  if (!(file instanceof File) || !/\.(jpe?g|png|gif|webp|pdf)$/i.test(file.name)) throw new HttpError(400, 'The receipt must be an image or PDF (JPG, PNG, GIF, WebP or PDF).');
  if (file.size > 5 * 1024 * 1024) throw new HttpError(413, 'Receipts can be at most 5 MB.');
  payment.receipt = { originalName: file.name, uploadedAt: new Date().toISOString(), url: URL.createObjectURL(file) };
  return { message: 'Receipt saved', invoice: invoiceFor(inv.reservation) };
}, 200);
del('/api/invoices/:id/payments/:paymentId/receipt', ({ params }) => {
  const inv = invoiceById(params.id);
  const payment = inv.payments.find((p: Rec) => p._id === params.paymentId);
  if (!payment?.receipt) throw new HttpError(404, 'This payment has no receipt.');
  payment.receipt = null;
  return { message: 'Receipt removed', invoice: invoiceFor(inv.reservation) };
});

const linkOut = (l: Rec) => ({ ...l, status: l.status === 'pending' && new Date(l.expiresAt) <= new Date() ? 'expired' : l.status, payUrl: `${location.origin}/pay/${l.token}` });
get('/api/invoices/:id/payment-links', ({ params }) => ({ links: db.paymentLinks.filter((l) => l.invoiceId === params.id).map(linkOut).reverse() }));
post('/api/invoices/:id/payment-links', ({ params, body }) => {
  const inv = invoiceById(params.id);
  const out = invoiceFor(inv.reservation);
  const amount = body.amount === undefined ? out.balance : Number(body.amount);
  if (!(amount > 0) || amount > out.balance) throw new HttpError(400, 'Link amount cannot exceed the balance.');
  const link = { _id: uid(), token: uid().replace(/-/g, '') + uid().replace(/-/g, ''), invoiceId: inv._id, amount, isDeposit: body.deposit === true, status: 'pending', provider: null, providerRef: null, sentTo: body.email ?? null, expiresAt: new Date(Date.now() + (body.expiresInHours ?? 72) * 3600_000).toISOString(), paidAt: null };
  db.paymentLinks.push(link);
  return { link: linkOut(link) };
});
post('/api/payment-links/:id/cancel', ({ params }) => {
  const link = find(db.paymentLinks, params.id, 'Link');
  link.status = 'cancelled';
  return { link: linkOut(link) };
}, 200);

const linkByToken = (token: string) => {
  const link = db.paymentLinks.find((l) => l.token === token);
  if (!link) throw new HttpError(404, 'This payment link was not found.');
  return link;
};
get('/api/public/pay/:token', ({ params }) => {
  const link = linkByToken(params.token);
  const inv = invoiceById(link.invoiceId);
  const out = invoiceFor(inv.reservation);
  const status = linkOut(link).status;
  return {
    link: { status, amount: link.amount, expiresAt: link.expiresAt, provider: link.provider },
    invoice: { invoiceNumber: inv.invoiceNumber, total: out.total, balance: out.balance, status: inv.status },
    hotel: { name: db.settings.name, currency: db.settings.currency, currencySymbol: db.settings.currencySymbol },
    guestFirstName: out.guestId?.firstName ?? '',
    providers: status === 'pending' ? GATEWAYS.filter((g) => g.configured && (g.id !== 'billplz' || db.settings.currency === 'MYR')).map(({ id, label, description }) => ({ id, label, description })) : [],
  };
});
post('/api/public/pay/:token/checkout', ({ params, body }) => {
  const link = linkByToken(params.token);
  if (link.status !== 'pending') throw new HttpError(410, 'This payment link is no longer active.');
  if (!GATEWAYS.some((g) => g.id === body.provider && g.configured)) throw new HttpError(400, 'That payment option is not available.');
  link.provider = body.provider;
  link.providerRef = `sbx_${uid().slice(0, 8)}`;
  return { url: `${location.origin}/pay/${link.token}?return=1&sandbox=${link.providerRef}` };
}, 200);
post('/api/public/pay/:token/sandbox-complete', ({ params, body }) => {
  const link = linkByToken(params.token);
  if (link.providerRef !== body.providerRef) throw new HttpError(400, 'That test payment was not started for this link.');
  const inv = invoiceById(link.invoiceId);
  inv.payments.push({ _id: uid(), method: 'online', kind: 'payment', amount: link.amount, reference: `${link.provider === 'stripe' ? 'Stripe' : link.provider === 'billplz' ? 'Billplz' : 'Test gateway'} ${link.providerRef}`, isDeposit: link.isDeposit, provider: link.provider, paidAt: new Date().toISOString(), recordedBy: null });
  link.status = 'paid';
  link.paidAt = new Date().toISOString();
  settle(inv);
  return { status: 'paid' };
}, 200);

// ─── card holds and deposits ─────────────────────────────────────────────────

get('/api/reservation-list/:id/holds', ({ params }) => ({ holds: db.holds.filter((h) => h.reservationId === params.id) }));
post('/api/reservation-list/:id/holds', ({ params, body }) => {
  const amount = Number(body.amount);
  if (!(amount > 0)) throw new HttpError(400, 'Hold amount must be greater than 0');
  if (!String(body.approvalCode ?? '').trim()) throw new HttpError(400, 'Enter the approval code printed by the terminal.');
  const hold = { _id: uid(), reservationId: params.id, amount, status: 'held', capturedAmount: 0, cardBrand: body.cardBrand ?? null, cardLast4: body.cardLast4 || null, approvalCode: body.approvalCode, walletType: null, note: body.note ?? '', createdAt: new Date().toISOString() };
  db.holds.push(hold);
  return { hold };
});
put('/api/holds/:id/release', ({ params }) => {
  const hold = find(db.holds, params.id, 'Hold');
  if (hold.status !== 'held') throw new HttpError(409, `This hold was already ${hold.status}.`);
  hold.status = 'released';
  return { hold };
});
put('/api/holds/:id/capture', ({ params, body }) => {
  const hold = find(db.holds, params.id, 'Hold');
  if (hold.status !== 'held') throw new HttpError(409, `This hold was already ${hold.status}.`);
  const amount = body.amount === undefined ? hold.amount : Number(body.amount);
  if (!(amount > 0) || amount > hold.amount) throw new HttpError(400, `A capture cannot be more than the hold of ${hold.amount.toFixed(2)}.`);
  const inv = db.invoices.find((i) => i.reservation === hold.reservationId);
  if (!inv) throw new HttpError(400, "Open this stay's invoice first, then capture the hold onto it.");
  inv.payments.push({ _id: uid(), method: 'card', kind: 'payment', amount, reference: 'Captured from card hold', isDeposit: false, paidAt: new Date().toISOString(), cardBrand: hold.cardBrand, cardLast4: hold.cardLast4, approvalCode: hold.approvalCode, recordedBy: recorder() });
  hold.status = 'captured';
  hold.capturedAmount = amount;
  settle(inv);
  return { hold, invoice: invoiceFor(inv.reservation) };
});
get('/api/reservation-list/:id/deposit', ({ params }) => {
  const res = find(db.reservations, params.id, 'Reservation');
  const type = db.settings.depositType === 'fixed' ? 'fixed' : 'percent';
  const percent = db.settings.depositPercent ?? 0;
  const fixed = db.settings.depositFixed ?? 0;
  const roomCharge = roomChargeOf(res);
  const required = type === 'fixed' ? Math.min(+fixed.toFixed(2), +roomCharge.toFixed(2)) : +(roomCharge * percent / 100).toFixed(2);
  const inv = db.invoices.find((i) => i.reservation === res._id);
  const paid = +(inv?.payments.filter((p: Rec) => p.isDeposit && p.kind === 'payment').reduce((sum: number, p: Rec) => sum + p.amount - refundedOf(inv, p._id), 0) ?? 0).toFixed(2);
  return { type, percent, fixed, refundDays: db.settings.depositRefundDays ?? 7, required, paid, outstanding: Math.max(+(required - paid).toFixed(2), 0), invoiceId: inv?._id ?? null };
});
post('/api/invoices/:id/send', ({ params }) => {
  const inv = invoiceById(params.id);
  if (inv.status === 'draft') inv.status = 'sent';
  inv.sentAt = new Date().toISOString();
  return { message: 'Invoice sent (demo: no email is delivered)', invoice: invoiceFor(inv.reservation) };
}, 200);
put('/api/invoices/:id/void', ({ params }) => {
  const inv = invoiceById(params.id);
  inv.status = 'void';
  return { invoice: invoiceFor(inv.reservation) };
});

// ─── folio windows (the demo has one bill per stay; group folios can be made and removed) ───

const masterOut = (m: Rec) => ({ _id: m._id, reservationId: null, master: true, billTo: 'company', label: m.label, company: { _id: m.companyId, name: db.companies.find((c: Rec) => c._id === m.companyId)?.name ?? '' }, stays: 0, invoice: null });
get('/api/folio-windows', ({ query }) => {
  const stay = query.get('reservationId');
  if (stay) {
    const res = find(db.reservations, stay, 'Reservation');
    const masters = res.companyId ? db.masterFolios.filter((m: Rec) => m.companyId === res.companyId).map(masterOut) : [];
    return { windows: [{ _id: `guest-${stay}`, reservationId: stay, master: false, billTo: 'guest', label: 'Guest', company: null, roomBlock: true, invoice: null }, ...masters] };
  }
  return { windows: db.masterFolios.filter((m: Rec) => m.companyId === query.get('companyId')).map(masterOut) };
});
post('/api/folio-windows', ({ body }) => {
  if (body.reservationId) throw new HttpError(400, 'Billing a stay to a company window is not available in the demo.');
  const label = String(body.label ?? '').trim();
  if (!label) throw new HttpError(400, 'Give the master folio a name, e.g. the event it is for.');
  find(db.companies, body.companyId, 'Company');
  if (db.masterFolios.some((m: Rec) => m.companyId === body.companyId && m.label.toLowerCase() === label.toLowerCase())) throw new HttpError(409, `That company already has a master folio called "${label}".`);
  const made = { _id: uid(), companyId: body.companyId, label };
  db.masterFolios.push(made);
  return { window: masterOut(made) };
});
get('/api/invoices/window/:id', ({ params }) => {
  const m = find(db.masterFolios, params.id, 'Master folio');
  const company = db.companies.find((c: Rec) => c._id === m.companyId);
  return { invoice: {
    _id: `master-${m._id}`, invoiceNumber: 'INV-GROUP', reservationId: null, guestId: null, lineItems: [], subtotal: 0, taxRate: 0, taxAmount: 0, total: 0, status: 'paid',
    payments: [], amountPaid: 0, balance: 0, createdAt: new Date().toISOString(),
    window: { _id: m._id, billTo: 'company', label: m.label, master: true }, company: { _id: company?._id, name: company?.name, billingEmail: company?.billingEmail ?? '', billingContact: company?.billingContact ?? '' },
  } };
});
del('/api/folio-windows/:id', ({ params }) => {
  db.masterFolios.splice(db.masterFolios.indexOf(find(db.masterFolios, params.id, 'Master folio')), 1);
  return { message: 'Master folio removed' };
});

// ─── activity, settings, announcements, shifts ────────────────────────────────

get('/api/activity-log', ({ query }) => {
  const action = query.get('action');
  const rows = db.activity.filter((a) => !action || a.action === action);
  const { rows: page, ...meta } = paginate(rows, query, 50);
  return { logs: page, ...meta };
});

// The demo signs in as an administrator, so nothing is ever held for approval.
get('/api/approvals', () => ({ approvals: [], total: 0, page: 1, pages: 0 }));
get('/api/approvals/pending-count', () => ({ count: 0 }));

get('/api/settings/hotel', () => ({ settings: db.settings }));
put('/api/settings/hotel', ({ body }) => {
  Object.assign(db.settings, body, { _id: db.settings._id });
  return { message: 'Settings updated successfully', settings: db.settings };
});

const sortedAnnouncements = () => [...db.announcements].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt.localeCompare(a.createdAt));
get('/api/announcements', () => ({ announcements: sortedAnnouncements() }));
post('/api/announcements', ({ body }) => {
  const announcement = { _id: uid(), authorId: person(db.currentUser), title: body.title, content: body.content, pinned: !!body.pinned, createdAt: new Date().toISOString() };
  db.announcements.push(announcement);
  return { message: 'Announcement created', announcement };
});
put('/api/announcements/:id', ({ params, body }) => {
  const a = find(db.announcements, params.id, 'Announcement');
  Object.assign(a, body, { _id: a._id, authorId: a.authorId });
  return { message: 'Announcement updated', announcement: a };
});
del('/api/announcements/:id', ({ params }) => {
  db.announcements.splice(db.announcements.indexOf(find(db.announcements, params.id, 'Announcement')), 1);
  return { message: 'Announcement deleted' };
});

get('/api/shifts', ({ query }) => {
  const start = Date.parse(query.get('start') ?? '');
  const end = Date.parse(query.get('end') ?? '');
  const shifts = db.shifts.filter((s) => Number.isNaN(start) || (Date.parse(s.date) >= start && Date.parse(s.date) <= end + DAY - 1));
  return { shifts };
});
post('/api/shifts', ({ body }) => {
  const shift = {
    _id: uid(), userId: person(db.users.find((u) => u._id === body.userId) ?? null), date: iso(Date.parse(body.date)),
    startTime: body.startTime, endTime: body.endTime, department: body.department ?? 'Front Desk', notes: body.notes ?? '',
    createdAt: new Date().toISOString(),
  };
  db.shifts.push(shift);
  return { message: 'Shift created', shift };
});
put('/api/shifts/:id', ({ params, body }) => {
  const shift = find(db.shifts, params.id, 'Shift');
  const { userId, date, ...rest } = body;
  Object.assign(shift, rest);
  if (userId) shift.userId = person(db.users.find((u) => u._id === userId) ?? null);
  if (date) shift.date = iso(Date.parse(date));
  return { message: 'Shift updated', shift };
});
del('/api/shifts/:id', ({ params }) => {
  db.shifts.splice(db.shifts.indexOf(find(db.shifts, params.id, 'Shift')), 1);
  return { message: 'Shift deleted' };
});

// ─── analytics (computed from the store so charts always have data) ──────────

const periodDays = (q: URLSearchParams) => (q.get('period') === '90d' ? 90 : 30);
const ymd = (ms: number) => iso(ms).slice(0, 10);

get('/api/analytics/occupancy-trend', ({ query }) => {
  const total = db.rooms.filter((r) => !r.isDeleted).length;
  const days = periodDays(query);
  return {
    trend: Array.from({ length: days }, (_, i) => {
      const day = todayStart() - (days - 1 - i) * DAY;
      const occupied = Math.min(total, db.reservations.filter((r) => live(r) && (r.checkedIn || r.checkedOut) && Date.parse(r.arrivalDate) <= day && Date.parse(r.departureDate) > day).length);
      return { date: ymd(day), occupied, total, rate: total ? Math.round((occupied / total) * 100) : 0 };
    }),
  };
});

get('/api/analytics/revenue-trend', ({ query }) => {
  const days = periodDays(query);
  return {
    trend: Array.from({ length: days }, (_, i) => {
      const day = todayStart() - (days - 1 - i) * DAY;
      return { date: ymd(day), revenue: earnedOn(ymd(day)), bookings: db.reservations.filter((r) => live(r) && sameDay(r.arrivalDate, day)).length };
    }),
  };
});

get('/api/analytics/kpis', ({ query }) => {
  const period = query.get('period');
  const days = period === 'all' ? null : periodDays(query);
  const rows = db.reservations.filter((r) => live(r) && (days === null || Date.parse(r.arrivalDate) >= todayStart() - days * DAY));
  const rooms = db.rooms.filter((r) => !r.isDeleted);
  const stayNights = rows.reduce((s, r) => s + r.daysOfStay, 0);
  const earnedDays = days === null ? null : Array.from({ length: days }, (_, i) => ymd(todayStart() - (days - 1 - i) * DAY));
  const earnedStays = db.reservations.filter((r) => live(r) && r.checkedIn);
  const inWindow = (key: string) => key <= ymd(todayStart()) && (earnedDays === null || earnedDays.includes(key));
  const earned = earnedStays.flatMap((r) => Object.entries(nightRatesOf(r)).filter(([key]) => inWindow(key)).map(([, rate]) => rate));
  const totalRevenue = +earned.reduce((s, x) => s + x, 0).toFixed(2);
  const totalNights = earned.length;
  const occupied = rooms.filter((r) => r.roomStatus === 'Occupied').length;
  const available = rooms.length * (days ?? 365);
  return {
    totalRevenue, totalBookings: rows.length, totalNights,
    revPAR: available ? +(totalRevenue / available).toFixed(2) : 0,
    adr: totalNights ? +(totalRevenue / totalNights).toFixed(2) : 0,
    avgStay: rows.length ? +(stayNights / rows.length).toFixed(1) : 0,
    occupancyRate: rooms.length ? Math.round((occupied / rooms.length) * 100) : 0,
    occupiedRooms: occupied, totalRooms: rooms.length, currencySymbol: db.settings.currencySymbol,
  };
});

get('/api/analytics/revenue-by-type', () => ({
  breakdown: db.roomDetails.map((t) => {
    const rows = db.reservations.filter((r) => live(r) && r.roomType === t._id);
    return { name: t.name, revenue: rows.reduce((s, r) => s + revenueOf(r), 0), count: rows.length };
  }).filter((b) => b.count).sort((a, b) => b.revenue - a.revenue),
}));

get('/api/analytics/booking-channels', () => {
  const by = new Map<string, { count: number; revenue: number }>();
  for (const r of db.reservations.filter(live)) {
    const e = by.get(r.bookingChannel) ?? { count: 0, revenue: 0 };
    by.set(r.bookingChannel, { count: e.count + 1, revenue: e.revenue + revenueOf(r) });
  }
  return { channels: [...by].map(([channel, v]) => ({ channel, ...v })).sort((a, b) => b.count - a.count) };
});

get('/api/analytics/monthly', () => {
  const now = new Date();
  return {
    summary: Array.from({ length: 12 }, (_, i) => {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (11 - i), 1));
      const month = d.toISOString().slice(0, 7);
      const rows = db.reservations.filter((r) => live(r) && String(r.arrivalDate).startsWith(month));
      const earned = db.reservations.filter((r) => live(r) && r.checkedIn)
        .flatMap((r) => Object.entries(nightRatesOf(r)).filter(([key]) => key.startsWith(month) && key <= ymd(todayStart())).map(([, rate]) => rate));
      return { month, revenue: +earned.reduce((s, x) => s + x, 0).toFixed(2), bookings: rows.length, nights: earned.length };
    }),
  };
});

// ─── maintenance ──────────────────────────────────────────────────────────────

get('/api/maintenance/stats', () => ({
  open: db.tickets.filter((t) => t.status === 'open').length,
  in_progress: db.tickets.filter((t) => t.status === 'in_progress').length,
  resolved: db.tickets.filter((t) => t.status === 'resolved').length,
  urgent: db.tickets.filter((t) => t.priority === 'urgent' && !['resolved', 'closed'].includes(t.status)).length,
}));
get('/api/maintenance', ({ query }) => {
  const rows = db.tickets
    .filter((t) => (['status', 'priority', 'category', 'roomId'] as const).every((k) => !query.get(k) || t[k] === query.get(k)))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const { rows: page, ...meta } = paginate(rows, query, 20);
  return { tickets: page.map(hydrateTicket), ...meta };
});
post('/api/maintenance', ({ body }) => {
  const now = new Date().toISOString();
  const ticket = {
    _id: uid(), ticketNumber: `MT-${String(Math.max(0, ...db.tickets.map((t) => parseInt(t.ticketNumber.slice(3), 10))) + 1).padStart(4, '0')}`,
    roomId: body.roomId ?? null, title: body.title, description: body.description ?? '', category: body.category ?? 'other',
    priority: body.priority ?? 'medium', status: 'open', resolutionNotes: '', resolvedAt: null,
    reportedBy: { fname: db.currentUser.fname, lname: db.currentUser.lname },
    assignedTo: body.assignedToId ? person(db.users.find((u) => u._id === body.assignedToId) ?? null) : null,
    createdAt: now, updatedAt: now,
  };
  db.tickets.push(ticket);
  return { ticket: hydrateTicket(ticket) };
});
put('/api/maintenance/:id', ({ params, body }) => {
  const t = find(db.tickets, params.id, 'Ticket');
  const { assignedToId, ...rest } = body;
  Object.assign(t, rest, { _id: t._id, updatedAt: new Date().toISOString() });
  if (assignedToId !== undefined) t.assignedTo = assignedToId ? person(db.users.find((u) => u._id === assignedToId) ?? null) : null;
  t.resolvedAt = t.status === 'resolved' ? t.resolvedAt ?? new Date().toISOString() : null;
  return { ticket: hydrateTicket(t) };
});
del('/api/maintenance/:id', ({ params }) => {
  db.tickets.splice(db.tickets.indexOf(find(db.tickets, params.id, 'Ticket')), 1);
  return { message: 'Ticket deleted' };
});

// ─── Rates and packages ──────────────────────────────────────────────────────

const CODE = /^[A-Z0-9][A-Z0-9-]{1,19}$/;
const KINDS = ['public', 'corporate', 'package', 'member'];
const POSTINGS = ['per_night', 'per_person', 'per_stay'];
const planOut = (p: Rec) => ({ ...p, packageIds: db.ratePlanPackages.filter((l: Rec) => l.ratePlanId === p._id).map((l: Rec) => l.packageId) });
const rateOut = (r: Rec) => ({ ...r, daysOfWeek: daysOf(r.dowMask) });
const realDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && dayKey(Date.parse(`${v}T00:00:00Z`)) === v;

const companyOut = (c: Rec) => {
  const plan = c.ratePlanId ? db.ratePlans.find((p: Rec) => p._id === c.ratePlanId) : null;
  return { ...c, owed: 0, overdue: 0, routingRules: c.routingRules ?? { room: 'guest', categories: {} }, ratePlan: plan ? { _id: plan._id, code: plan.code, name: plan.name } : null, reservationCount: db.reservations.filter((r: Rec) => r.companyId === c._id).length };
};
const companyFields = (body: Rec, current?: Rec) => {
  const name = body.name !== undefined ? String(body.name).trim() : current?.name;
  if (!name) throw new HttpError(400, 'name: Name is required');
  if (body.type !== undefined && !['company', 'travel_agent'].includes(body.type)) throw new HttpError(400, 'type: Invalid option');
  if (body.billingEmail && !/^\S+@\S+\.\S+$/.test(String(body.billingEmail).trim())) throw new HttpError(400, 'billingEmail: Billing email is not valid');
  if (body.commissionPct !== undefined && (body.commissionPct < 0 || body.commissionPct > 100)) throw new HttpError(400, 'commissionPct: Too big');
  if (body.termsDays !== undefined && (!Number.isInteger(body.termsDays) || body.termsDays < 0 || body.termsDays > 365)) throw new HttpError(400, 'termsDays: Invalid');
  if (body.creditLimit != null && body.creditLimit < 0) throw new HttpError(400, 'creditLimit: Too small');
  if (body.ratePlanId && !db.ratePlans.some((p: Rec) => p._id === body.ratePlanId)) throw new HttpError(400, 'Rate plan not found');
  const regNo = body.regNo !== undefined ? String(body.regNo).trim() : current?.regNo ?? '';
  const clash = db.companies.find((c: Rec) => c._id !== current?._id && (c.name.toLowerCase() === name.toLowerCase() || (regNo && c.regNo === regNo)));
  if (clash) throw new HttpError(409, clash.name.toLowerCase() === name.toLowerCase() ? `A company named "${clash.name}" already exists` : `Registration number ${regNo} already belongs to "${clash.name}"`);
  const out: Rec = { ...body, name, regNo };
  for (const k of ['billingContact', 'billingEmail', 'billingAddress']) if (out[k] !== undefined) out[k] = String(out[k]).trim();
  return out;
};

get('/api/companies', ({ query }) => {
  const search = query.get('search')?.trim() ?? '';
  let rows = db.companies.map(companyOut);
  if (search) rows = rows.filter((c: Rec) => includes(`${c.name} ${c.regNo} ${c.billingContact}`, search));
  if (query.get('type')) rows = rows.filter((c: Rec) => c.type === query.get('type'));
  if (query.get('active')) rows = rows.filter((c: Rec) => String(c.active) === query.get('active'));
  const key = query.get('sort'); const dir = query.get('dir') === 'desc' ? -1 : 1;
  const by: Record<string, (c: Rec) => string | number> = { name: (c) => c.name.toLowerCase(), type: (c) => c.type, terms: (c) => c.termsDays, stays: (c) => c.reservationCount, status: (c) => Number(c.active) };
  rows.sort((a: Rec, b: Rec) => { const f = by[key ?? 'name'] ?? by.name; return (f(a) < f(b) ? -1 : f(a) > f(b) ? 1 : 0) * dir; });
  const { rows: page, ...meta } = paginate(rows, query, 20);
  return { companies: page, ...meta };
});
post('/api/companies', ({ body }) => {
  const data = companyFields(body);
  const company: Rec = { type: 'company', billingContact: '', billingEmail: '', billingAddress: '', termsDays: 30, creditLimit: null, ratePlanId: null, commissionPct: 0, active: true, ...data, _id: uid() };
  db.companies.push(company);
  logActivity('company_created', `Company "${company.name}" created`, 'company', company._id);
  return { message: 'Company created', company: companyOut(company) };
});
put('/api/companies/:id', ({ params, body }) => {
  const company = find(db.companies, params.id, 'Company');
  Object.assign(company, companyFields(body, company));
  logActivity('company_updated', `Company "${company.name}" updated`, 'company', company._id);
  return { message: 'Company updated', company: companyOut(company) };
});
get('/api/companies/:id/account', ({ params }) => {
  const c = find(db.companies, params.id, 'Company');
  return { companyId: c._id, name: c.name, owed: 0, overdue: 0, aging: { current: 0, d30: 0, d60: 0, d90: 0, over90: 0 }, creditLimit: c.creditLimit ?? null, overLimit: false, termsDays: c.termsDays ?? 30, invoices: [] };
});
// The demo has no company invoices, so the receivables report shows a fixed sample for the first companies.
get('/api/ar-aging', () => {
  const sample = [
    { current: 2400, d30: 1800, d60: 950, d90: 0, over90: 0 },
    { current: 600, d30: 0, d60: 0, d90: 1200, over90: 3100 },
    { current: 1500, d30: 420, d60: 0, d90: 0, over90: 0 },
  ];
  const companies = db.companies.slice(0, sample.length).map((c: Rec, i: number) => {
    const aging = sample[i];
    const owed = Object.values(aging).reduce((a: number, b) => a + (b as number), 0);
    return { companyId: c._id, name: c.name, type: c.type, owed, aging, termsDays: c.termsDays ?? 30, creditLimit: c.creditLimit ?? null, overLimit: c.creditLimit != null && owed > c.creditLimit };
  }).sort((a: Rec, b: Rec) => b.owed - a.owed);
  const keys = ['current', 'd30', 'd60', 'd90', 'over90'];
  const aging = Object.fromEntries(keys.map((k) => [k, companies.reduce((t: number, c: Rec) => t + c.aging[k], 0)]));
  return { asOf: new Date().toISOString().slice(0, 10), companies, totals: { owed: companies.reduce((t: number, c: Rec) => t + c.owed, 0), aging } };
});
del('/api/companies/:id', ({ params }) => {
  const company = find(db.companies, params.id, 'Company');
  const used = db.reservations.filter((r: Rec) => r.companyId === company._id).length;
  if (used) throw new HttpError(409, `${company.name} has ${used} stay${used === 1 ? '' : 's'} on record. Switch it off instead of deleting it.`);
  db.companies.splice(db.companies.indexOf(company), 1);
  return { message: 'Company deleted' };
});

get('/api/rate-plans', () => ({ plans: db.ratePlans.map(planOut) }));
post('/api/rate-plans', ({ body }) => {
  const code = String(body.code ?? '').trim().toUpperCase();
  const name = String(body.name ?? '').trim();
  if (!CODE.test(code)) throw new HttpError(400, 'The code is 2 to 20 letters, numbers or dashes, such as CORP-2026.');
  if (!name || name.length > 60) throw new HttpError(400, 'Enter a name of up to 60 characters.');
  if (!KINDS.includes(body.kind)) throw new HttpError(400, `The kind must be one of: ${KINDS.join(', ')}.`);
  if (db.ratePlans.some((p: Rec) => p.code === code)) throw new HttpError(409, `A rate plan with the code ${code} already exists.`);
  const plan = { _id: uid(), code, name, description: String(body.description ?? '').trim(), kind: body.kind, active: true, isDefault: false };
  db.ratePlans.push(plan);
  return { plan: planOut(plan) };
});
put('/api/rate-plans/:id', ({ params, body }) => {
  const plan = find(db.ratePlans, params.id, 'Rate plan');
  const code = String(body.code ?? plan.code).trim().toUpperCase();
  if (plan.isDefault && (code !== plan.code || body.active === false)) throw new HttpError(400, 'The default plan keeps its code and cannot be switched off.');
  if (!CODE.test(code)) throw new HttpError(400, 'The code is 2 to 20 letters, numbers or dashes, such as CORP-2026.');
  if (db.ratePlans.some((p: Rec) => p.code === code && p._id !== plan._id)) throw new HttpError(409, `A rate plan with the code ${code} already exists.`);
  if (body.name !== undefined && !String(body.name).trim()) throw new HttpError(400, 'Enter a name of up to 60 characters.');
  Object.assign(plan, { code, name: String(body.name ?? plan.name).trim(), description: body.description ?? plan.description, active: body.active ?? plan.active, kind: plan.isDefault ? plan.kind : body.kind ?? plan.kind });
  return { plan: planOut(plan) };
});
del('/api/rate-plans/:id', ({ params }) => {
  const plan = find(db.ratePlans, params.id, 'Rate plan');
  if (plan.isDefault) throw new HttpError(400, 'The default plan cannot be deleted.');
  if (db.reservations.some((r) => r.ratePlanId === plan._id)) throw new HttpError(409, `${plan.code} is in use by existing bookings, so it cannot be deleted. Switch it off instead and it stops being offered.`);
  db.ratePlans.splice(db.ratePlans.indexOf(plan), 1);
  db.rates = db.rates.filter((r: Rec) => r.ratePlanId !== plan._id);
  db.ratePlanPackages = db.ratePlanPackages.filter((l: Rec) => l.ratePlanId !== plan._id);
  return { message: 'Rate plan deleted' };
});
put('/api/rate-plans/:id/packages', ({ params, body }) => {
  const plan = find(db.ratePlans, params.id, 'Rate plan');
  const ids: string[] = Array.isArray(body.packageIds) ? [...new Set<string>(body.packageIds)] : [];
  if (!Array.isArray(body.packageIds)) throw new HttpError(400, 'Send the packages as a list of ids.');
  if (ids.some((id) => !db.packages.some((p: Rec) => p._id === id))) throw new HttpError(400, 'One of those packages does not exist.');
  db.ratePlanPackages = [...db.ratePlanPackages.filter((l: Rec) => l.ratePlanId !== plan._id), ...ids.map((packageId) => ({ ratePlanId: plan._id, packageId }))];
  return { packageIds: ids };
});

get('/api/rate-plans/:id/rates', ({ params }) => {
  const plan = find(db.ratePlans, params.id, 'Rate plan');
  return { rates: db.rates.filter((r: Rec) => r.ratePlanId === plan._id).sort((a: Rec, b: Rec) => a.validFrom.localeCompare(b.validFrom)).map(rateOut) };
});
const cleanRate = (body: Rec, base: Rec = {}) => {
  const roomTypeId = body.roomTypeId ?? base.roomTypeId;
  if (!db.roomDetails.some((t) => t._id === roomTypeId)) throw new HttpError(400, 'That room type does not exist.');
  const validFrom = body.validFrom ?? base.validFrom, validTo = body.validTo ?? base.validTo;
  if (!realDate(validFrom) || !realDate(validTo)) throw new HttpError(400, 'Enter real dates as YYYY-MM-DD.');
  if (validTo < validFrom) throw new HttpError(400, 'The end date must not be before the start date.');
  const price = Number(body.price ?? base.price);
  if (!Number.isFinite(price) || price < 0) throw new HttpError(400, 'Enter the nightly price as a number, zero or more.');
  const extra = body.extraAdult === undefined ? base.extraAdult : body.extraAdult;
  const extraAdult = extra == null || extra === '' ? null : Number(extra);
  if (extraAdult !== null && (!Number.isFinite(extraAdult) || extraAdult < 0)) throw new HttpError(400, 'Enter the extra adult price as a number, zero or more.');
  const days = body.daysOfWeek;
  if (days !== undefined && (!Array.isArray(days) || days.length === 0 || !days.every((d: number) => Number.isInteger(d) && d >= 0 && d <= 6))) throw new HttpError(400, 'Choose at least one day of the week (0 is Sunday, 6 is Saturday).');
  const los = (v: unknown, label: string) => { if (v == null || v === '') return null; const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new HttpError(400, `${label} stay must be a whole number of nights, 1 or more.`); return n; };
  const minLos = los(body.minLos === undefined ? base.minLos : body.minLos, 'Minimum'), maxLos = los(body.maxLos === undefined ? base.maxLos : body.maxLos, 'Maximum');
  if (minLos && maxLos && maxLos < minLos) throw new HttpError(400, 'The maximum stay cannot be shorter than the minimum stay.');
  return {
    roomTypeId, validFrom, validTo, dowMask: days ? maskOf(days) : base.dowMask ?? ALL_DAYS, price, extraAdult, minLos, maxLos,
    closed: body.closed ?? base.closed ?? false, closedToArrival: body.closedToArrival ?? base.closedToArrival ?? false, closedToDeparture: body.closedToDeparture ?? base.closedToDeparture ?? false,
  };
};
post('/api/rate-plans/:id/rates', ({ params, body }) => {
  const plan = find(db.ratePlans, params.id, 'Rate plan');
  const rate = { _id: uid(), ratePlanId: plan._id, ...cleanRate(body) };
  db.rates.push(rate);
  return { rate: rateOut(rate) };
});
put('/api/rates/:id', ({ params, body }) => {
  const rate = find(db.rates, params.id, 'Rate');
  Object.assign(rate, cleanRate(body, rate));
  return { rate: rateOut(rate) };
});
del('/api/rates/:id', ({ params }) => {
  db.rates.splice(db.rates.indexOf(find(db.rates, params.id, 'Rate')), 1);
  return { message: 'Rate deleted' };
});

get('/api/rates/quote', ({ query }) => {
  const arrival = query.get('arrival') ?? '', departure = query.get('departure') ?? '';
  const adults = Number(query.get('adults') ?? 1);
  if (!realDate(arrival) || !realDate(departure)) throw new HttpError(400, 'Enter real arrival and departure dates as YYYY-MM-DD.');
  if (!Number.isInteger(adults) || adults < 1) throw new HttpError(400, 'A stay needs at least one adult.');
  if (departure <= arrival) throw new HttpError(400, 'Departure must be after arrival.');
  const type = find(db.roomDetails, query.get('roomType') ?? '', 'Room type');
  const planId = query.get('ratePlan');
  const plan: Rec = planId ? find(db.ratePlans, planId, 'Rate plan') : defaultPlanOf();
  if (!plan.active) throw new HttpError(409, 'This rate plan is not active.');
  const result = priceOf(plan, type._id, arrival, departure, adults);
  const lines = packageLines(packagesOf(plan), result.nights.length, adults);
  return { plan: { _id: plan._id, code: plan.code, name: plan.name }, roomType: { _id: type._id, name: type.name }, ...result, packages: lines, grandTotal: +(result.total + lines.reduce((s, l) => s + l.total, 0)).toFixed(2) };
});

// ─── Night audit ───────────────────────────────────────────────────────────────
// The demo starts with yesterday still open so the audit can be tried; running it moves the date on to today (resets on reload).
const audit: { businessDate: string; runs: Rec[] } = { businessDate: dayKey(todayStart() - DAY), runs: [] };
const onDay = (iso: string, key: string) => dayKey(Date.parse(iso)) === key;
const stayRef = (r: Rec) => ({ id: r._id, reservationId: r.reservationId, guest: guestName(db.guests.find((x: Rec) => x._id === r.customerId) ?? null) });
const auditChecks = (date: string) => ({
  arrivalsNotCheckedIn: db.reservations.filter((r: Rec) => !r.checkedIn && !r.cancelled && onDay(r.arrivalDate, date)).map(stayRef),
  departuresNotCheckedOut: db.reservations.filter((r: Rec) => r.checkedIn && !r.checkedOut && !r.cancelled && dayKey(Date.parse(r.departureDate)) <= date).map(stayRef),
  occupiedWithoutStay: [] as { id: string; roomNumber: number }[],
});
const auditFigures = (date: string) => {
  const sold = db.reservations.filter((r: Rec) => !r.cancelled && r.checkedIn && nightRatesOf(r)[date] !== undefined);
  const roomRevenue = earnedOn(date), roomsAvailable = db.rooms.length;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return {
    roomsAvailable, nightsSold: sold.length, roomRevenue,
    occupancy: roomsAvailable ? r2((sold.length / roomsAvailable) * 100) : 0,
    adr: sold.length ? r2(roomRevenue / sold.length) : 0, revpar: roomsAvailable ? r2(roomRevenue / roomsAvailable) : 0,
    arrivals: db.reservations.filter((r: Rec) => r.checkedIn && !r.cancelled && onDay(r.arrivalDate, date)).length,
    departures: db.reservations.filter((r: Rec) => r.checkedOut && onDay(r.departureDate, date)).length,
    noShows: 0, payments: {} as Record<string, number>,
  };
};
get('/api/night-audit/preview', () => {
  const last = audit.runs[0];
  return {
    businessDate: audit.businessDate, canRun: audit.businessDate < dayKey(todayStart()),
    checks: auditChecks(audit.businessDate), figures: auditFigures(audit.businessDate),
    lastRun: last ? { businessDate: last.businessDate, runAt: last.runAt, mode: last.mode } : null,
  };
});
get('/api/night-audit', () => ({ runs: audit.runs }));
post('/api/night-audit', ({ body }) => {
  const date = audit.businessDate;
  if (date >= dayKey(todayStart())) throw new HttpError(409, `The business date ${date} has not ended yet, so there is nothing to close.`);
  const chosen: string[] = body?.noShowIds ?? [];
  const due = auditChecks(date).arrivalsNotCheckedIn.map((r) => r.id);
  if (chosen.some((id) => !due.includes(id))) throw new HttpError(400, 'Only confirmed arrivals due on the business date can be marked as no-shows.');
  const checks = auditChecks(date);
  db.reservations.filter((r: Rec) => chosen.includes(r._id)).forEach((r: Rec) => { r.noShow = true; r.cancelled = true; });
  const figures = { ...auditFigures(date), noShows: chosen.length };
  const run = {
    _id: uid(), businessDate: date, mode: 'manual', runAt: iso(Date.now()), runBy: { fname: 'Demo', lname: 'Admin' },
    summary: { figures, unresolved: { arrivals: checks.arrivalsNotCheckedIn.length - chosen.length, departures: checks.departuresNotCheckedOut.length, rooms: 0 }, invoicesRefreshed: 0 },
  };
  audit.runs.unshift(run);
  audit.businessDate = dayKey(Date.parse(`${date}T00:00:00Z`) + DAY);
  return { run, businessDate: audit.businessDate };
}, 200);

get('/api/packages', () => ({ packages: db.packages }));
const cleanPackage = (body: Rec, base: Rec = {}) => {
  const code = String(body.code ?? base.code ?? '').trim().toUpperCase(), name = String(body.name ?? base.name ?? '').trim(), price = Number(body.price ?? base.price);
  const posting = body.posting ?? base.posting ?? 'per_night';
  if (!CODE.test(code)) throw new HttpError(400, 'The code is 2 to 20 letters, numbers or dashes, such as BKF.');
  if (!name || name.length > 60) throw new HttpError(400, 'Enter a name of up to 60 characters.');
  if (!Number.isFinite(price) || price < 0) throw new HttpError(400, 'Enter the price as a number, zero or more.');
  if (!POSTINGS.includes(posting)) throw new HttpError(400, `Post it ${POSTINGS.join(', ')}.`);
  return { code, name, price, posting, taxable: body.taxable ?? base.taxable ?? true };
};
post('/api/packages', ({ body }) => {
  const values = cleanPackage(body);
  if (db.packages.some((p: Rec) => p.code === values.code)) throw new HttpError(409, `A package with the code ${values.code} already exists.`);
  const pkg = { _id: uid(), ...values };
  db.packages.push(pkg);
  return { package: pkg };
});
put('/api/packages/:id', ({ params, body }) => {
  const pkg = find(db.packages, params.id, 'Package');
  const values = cleanPackage(body, pkg);
  if (db.packages.some((p: Rec) => p.code === values.code && p._id !== pkg._id)) throw new HttpError(409, `A package with the code ${values.code} already exists.`);
  Object.assign(pkg, values);
  return { package: pkg };
});
del('/api/packages/:id', ({ params }) => {
  const pkg = find(db.packages, params.id, 'Package');
  db.packages.splice(db.packages.indexOf(pkg), 1);
  db.ratePlanPackages = db.ratePlanPackages.filter((l: Rec) => l.packageId !== pkg._id);
  return { message: 'Package deleted' };
});
