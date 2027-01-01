// ─── Types ────────────────────────────────────────────────────────────────────

export interface AuthUser {
  _id: string;
  fname: string;
  lname: string;
  email: string;
  role: 'User' | 'Administrator';
}

export interface NotificationItem {
  _id: string;
  type: string;
  title: string;
  message: string;
  link?: string;
  read: boolean;
  createdAt: string;
}

export interface StaffUser {
  _id: string;
  fname: string;
  lname: string;
  email: string;
  role: 'User' | 'Administrator';
}

export interface RoomDetail {
  _id: string;
  name: string;
  description?: string;
  price: number;
}

export interface Room {
  _id: string;
  roomNumber: number;
  roomType: RoomDetail | string;
  roomStatus: 'Vacant' | 'Occupied' | 'Maintenance' | 'Out Of Order';
  housekeeping?: HousekeepingTask | string | null;
  currentReservation?: Reservation | string | null;
}

export interface GuestDocument {
  _id: string;
  filename: string;
  originalName: string;
  uploadedAt: string;
}

export interface Guest {
  _id: string;
  customerId: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  identification: string;
  dateOfBirth: string;
  nationality: string;
  address: string;
  notes?: string;
  documents?: GuestDocument[];
}

export interface Reservation {
  _id: string;
  reservationId: string;
  customerId: Guest | string;
  numAdults: number;
  numChildren?: number;
  arrivalDate: string;
  departureDate: string;
  daysOfStay: number;
  /** What the room costs for the whole stay, from the nights as they were priced when booked. */
  roomCharge: number;
  roomType: RoomDetail | string;
  bookingChannel: string;
  checkedIn: boolean;
  checkedOut: boolean;
  cancelled: boolean;
  room?: Room | string | null;
  earlyCheckIn?: boolean;
  lateCheckOut?:  boolean;
  noShow?:        boolean;
  /** The rate plan the stay was sold under. Missing on a stay booked before rate plans existed. */
  ratePlan?: { _id: string; code: string; name: string } | null;
  /** The company or travel agent this stay is billed to, if any. */
  company?: { _id: string; name: string } | null;
  created_at: string;
}

export type CompanyType = 'company' | 'travel_agent';
/** Where a company's charges are billed: the room (with its taxes) and, per folio category, the company or the guest. */
export interface RoutingRules {
  room: 'company' | 'guest';
  categories: Partial<Record<string, 'company' | 'guest'>>;
}
export const ROUTABLE_CATEGORIES = ['Room Service', 'Minibar', 'Laundry', 'Parking', 'Phone', 'Spa', 'Other'] as const;

export interface Company {
  _id: string;
  name: string;
  type: CompanyType;
  regNo: string;
  billingContact: string;
  billingEmail: string;
  billingAddress: string;
  termsDays: number;
  /** Null means no limit. It only ever warns. */
  creditLimit: number | null;
  ratePlanId: string | null;
  ratePlan: { _id: string; code: string; name: string } | null;
  commissionPct: number;
  routingRules: RoutingRules;
  active: boolean;
  reservationCount: number;
  /** What it still owes on its company invoices, and the part of that past its due date. */
  owed: number;
  overdue: number;
}
export interface CompanyAccountInvoice {
  _id: string;
  invoiceNumber: string;
  total: number;
  amountPaid: number;
  balance: number;
  status: InvoiceStatus;
  dueDate: string | null;
  daysOverdue: number;
  windowLabel: string;
  master: boolean;
  reservationCode: string | null;
}
export interface CompanyAccount {
  companyId: string;
  name: string;
  owed: number;
  overdue: number;
  creditLimit: number | null;
  overLimit: boolean;
  termsDays: number;
  aging: Record<AgingKey, number>;
  invoices: CompanyAccountInvoice[];
}
export type AgingKey = 'current' | 'd30' | 'd60' | 'd90' | 'over90';
export const AGING_BUCKETS: { key: AgingKey; label: string }[] = [
  { key: 'current', label: 'Not yet due' }, { key: 'd30', label: '1–30 days' }, { key: 'd60', label: '31–60 days' },
  { key: 'd90', label: '61–90 days' }, { key: 'over90', label: 'Over 90 days' },
];
export interface ArAging {
  asOf: string;
  companies: { companyId: string; name: string; type: CompanyType; owed: number; aging: Record<AgingKey, number>; termsDays: number; creditLimit: number | null; overLimit: boolean }[];
  totals: { owed: number; aging: Record<AgingKey, number> };
}
export type CompanyInput = Partial<Omit<Company, '_id' | 'ratePlan' | 'reservationCount'>>;

export interface HousekeepingTask {
  _id: string;
  type: string;
  description: string;
  status: 'Pending' | 'In Progress' | 'Completed';
  priority: 'Low' | 'Medium' | 'High';
  category?: 'Housekeeping' | 'Maintenance';
  assignedTo?: AuthUser | string | null;
  createdDate: string;
  dueDate?: string;
  completedDate?: string;
  roomId: Room | string;
}

export interface InventoryItem {
  _id: string;
  code: string;
  name: string;
  description: string;
  type: string;
  amount: number;
  price: number;
}

export interface DashboardStats {
  occupancy?: { occupied: number; total: number; rate: number };
  currentGuests?: number;
  expectedArrivals?: number;
  expectedDepartures?: number;
  dailyRevenue?: number;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Derive a human-readable status from boolean flags */
export function reservationStatus(r: Reservation): string {
  if (r.noShow) return 'No-Show';
  if (r.cancelled) return 'Cancelled';
  if (r.checkedOut) return 'Checked Out';
  if (r.checkedIn) return 'Checked In';
  return 'Confirmed';
}

/** The room charge for the stay. The server adds up each night at the price it was booked at, so a later price change does not alter it. */
export function reservationTotal(r: Reservation): number {
  return r.roomCharge;
}

// Staff changes to money, deletions and reservations wait for an administrator (HTTP 202).
export class PendingApprovalError extends Error {
  constructor(message = 'Sent for administrator approval') {
    super(message);
    this.name = 'PendingApprovalError';
  }
}

/** A failed request, with the status and any machine-readable fields the server sent (for example `code`). */
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly details: Record<string, any> = {}) {
    super(message);
    this.name = 'ApiError';
  }
  get code(): string | undefined { return this.details.code; }
}

// Reads that many pages share (guests, room types, reports, ...) are kept for a short while so moving between
// pages does not refetch them. Any successful write, sign-in or sign-out empties the whole cache, so what you
// change yourself is never stale; only other people's changes can lag, by at most the TTL.
const TTL = { live: 15_000, list: 60_000, reference: 5 * 60_000 } as const;
const cache = new Map<string, { at: number; ttl: number; value: Promise<unknown> }>();

export const clearApiCache = () => cache.clear();

async function request<T>(url: string, options?: RequestInit, ttl?: number): Promise<T> {
  const method = options?.method ?? 'GET';
  if (method !== 'GET') {
    return send<T>(url, options).then((body) => { clearApiCache(); return body; });
  }
  if (!ttl) return send<T>(url, options);

  const hit = cache.get(url);
  // Callers get their own copy, so one page sorting or editing its list cannot change another's.
  if (hit && Date.now() - hit.at < hit.ttl) return structuredClone(await hit.value) as T;
  const value = send<T>(url, options);
  cache.set(url, { at: Date.now(), ttl, value });
  // A failed read must not be remembered.
  value.catch(() => { if (cache.get(url)?.value === value) cache.delete(url); });
  return structuredClone(await value) as T;
}

async function send<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...options?.headers },
    ...options,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(body.message || body.error?.message || body.error || `Request failed: ${res.status}`, res.status, body);
  }
  const body = await res.json();
  if (res.status === 202 && body.pending) throw new PendingApprovalError(body.message);
  return body;
}

// ─── Auth API ─────────────────────────────────────────────────────────────────

export const authApi = {
  login: (email: string, password: string) =>
    request<{ user: AuthUser }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  logout: () =>
    request<{ message: string }>('/auth/logout', { method: 'POST' }),

  validate: () =>
    request<{ valid: boolean; user?: AuthUser }>('/auth/validate'),

  register: (data: { fname: string; lname: string; email: string; password: string }) =>
    request<{ message: string }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
};

// ─── Dashboard API ────────────────────────────────────────────────────────────

export const dashboardApi = {
  getOccupancy: () =>
    request<{ occupied: number; total: number; rate: number }>('/api/dashboard/getOccupancy', undefined, TTL.live),
  getCurrentGuests: () =>
    request<{ count: number }>('/api/dashboard/getCurrentGuests', undefined, TTL.live),
  getArrivals: () =>
    request<{ count: number }>('/api/dashboard/getArrivals', undefined, TTL.live),
  getDepartures: () =>
    request<{ count: number }>('/api/dashboard/getDepartures', undefined, TTL.live),
  getDailyRevenue: () =>
    request<{ revenue: number }>('/api/dashboard/getDailyRevenue', undefined, TTL.live),
  /** Booked revenue per arrival day for the last seven days, today last. */
  getWeeklyRevenue: () =>
    request<{ days: { date: string; revenue: number }[] }>('/api/dashboard/getWeeklyRevenue', undefined, TTL.live),
};

// ─── Reservation API ──────────────────────────────────────────────────────────

// Calendar types
export interface CalendarReservation {
  _id: string;
  reservationId: string;
  customerId: { firstName: string; lastName: string } | null;
  roomType: { _id: string; name: string } | null;
  arrivalDate: string;
  departureDate: string;
  checkedIn: boolean;
  checkedOut: boolean;
}

export interface CalendarRoom {
  _id: string;
  roomNumber: number;
  roomType: { _id: string; name: string } | null;
  roomStatus: string;
  reservations: CalendarReservation[];
}

export const reservationApi = {
  /** Billing totals over every reservation. */
  getSummary: () =>
    request<{ todayRevenue: number; pending: number; totalRevenue: number }>('/api/reservation-list/summary', undefined, TTL.live),

  /** The first few arrivals still to check in today, and how many there are in all. */
  getArrivalsToday: () =>
    request<{ reservations: Reservation[]; count: number }>('/api/reservation-list/arrivals-today', undefined, TTL.live),

  getAll: (page = 1, limit = 20, search = '', status = '', sort?: { key: string; dir: 'asc' | 'desc' } | null) => {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (search) params.set('search', search);
    if (status) params.set('status', status);
    if (sort) { params.set('sort', sort.key); params.set('dir', sort.dir); }
    return request<{ reservations: Reservation[]; total: number; page: number; pages: number }>(
      `/api/reservation-list?${params}`
    );
  },

  create: (data: {
    customerId: string;
    /** Optional: reserve this specific room of the booked type. */
    roomId?: string;
    numAdults: number;
    numChildren?: number;
    arrivalDate: string;
    departureDate: string;
    daysOfStay: number;
    roomType: string;
    bookingChannel: string;
    /** Sell under this plan; the default plan when left out (or the company's plan, when a company is given). */
    ratePlanId?: string;
    /** Bill the stay to this company or travel agent. */
    companyId?: string;
    /** Administrators only: sell even when the plan's restrictions say no. */
    overrideRestrictions?: boolean;
  }) =>
    request<{ message: string; reservation: Reservation }>('/api/reservation-list', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  edit: (id: string, data: {
    guestId?: string; roomType?: string;
    arrivalDate?: string; departureDate?: string;
    numAdults?: number; numChildren?: number; bookingChannel?: string;
    /** Move the stay to another rate plan; every night is repriced under it. */
    ratePlanId?: string;
    /** Bill the stay to a company; null takes it off one. */
    companyId?: string | null;
  }) =>
    request<{ message: string; reservation: Reservation }>(`/api/reservation-list/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  cancel: (id: string) =>
    request<{ message: string; deposit?: DepositOutcome }>(`/api/reservation-list/${id}`, { method: 'PUT' }),

  extend: (id: string, departureDate: string) =>
    request<{ message: string }>(`/api/reservation-list/${id}/extend`, {
      method: 'PUT',
      body: JSON.stringify({ departureDate }),
    }),

  checkIn: (id: string, roomId: string) =>
    request<{ message: string }>(`/api/reservation-list/${id}/check-in`, {
      method: 'PUT',
      body: JSON.stringify({ roomId }),
    }),

  checkOut: (id: string, allowUnpaid = false) =>
    request<{ message: string }>(`/api/reservation-list/${id}/check-out`, {
      method: 'PUT',
      body: JSON.stringify({ allowUnpaid }),
    }),

  setFlags: (id: string, flags: { earlyCheckIn?: boolean; lateCheckOut?: boolean }) =>
    request<{ message: string; reservation: Reservation }>(`/api/reservation-list/${id}/flags`, {
      method: 'PATCH',
      body: JSON.stringify(flags),
    }),

  markNoShow: (id: string) =>
    request<{ message: string; reservation: Reservation }>(`/api/reservation-list/${id}/no-show`, { method: 'PATCH' }),

  scan: (code: string) =>
    request<{ reservation: Reservation; vacantRooms: Room[] }>(`/api/reservation-list/scan/${encodeURIComponent(code)}`),
};

// ─── Room API ─────────────────────────────────────────────────────────────────

export const roomApi = {
  getAll: () =>
    request<{ rooms: Room[] }>('/api/room-rack', undefined, TTL.live),

  getTypes: () =>
    request<{ roomDetails: RoomDetail[] }>('/api/room-types', undefined, TTL.reference),

  create: (data: { roomNumber: number; roomType: string }) =>
    request<{ message: string; room: Room }>('/api/room-rack', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  update: (id: string, data: Partial<Room>) =>
    request<{ message: string; room: Room }>(`/api/room-rack/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  delete: (id: string) =>
    request<{ message: string }>(`/api/room-rack/${id}`, { method: 'DELETE' }),
};

// ─── Guest API ────────────────────────────────────────────────────────────────

export const guestApi = {
  getAll: (page = 1, limit = 20, search = '', sort?: { key: string; dir: 'asc' | 'desc' } | null) => {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (search) params.set('search', search);
    if (sort) { params.set('sort', sort.key); params.set('dir', sort.dir); }
    return request<{ guests: Guest[]; total: number; page: number; pages: number }>(
      `/api/guests?${params}`, undefined, TTL.list,
    );
  },

  getReservations: (id: string) =>
    request<{ reservations: Reservation[] }>(`/api/guests/${id}/reservations`),

  create: (data: Omit<Guest, '_id' | 'customerId'>) =>
    request<{ message: string; guest: Guest }>('/api/guests', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  update: (id: string, data: Partial<Guest>) =>
    request<{ message: string; guest: Guest }>(`/api/guests/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  delete: (id: string) =>
    request<{ message: string }>(`/api/guests/${id}`, { method: 'DELETE' }),

  checkDuplicates: (firstName: string, lastName: string, identification: string) =>
    request<{ duplicates: Guest[] }>(
      `/api/guests/check-duplicates?firstName=${encodeURIComponent(firstName)}&lastName=${encodeURIComponent(lastName)}&identification=${encodeURIComponent(identification)}`
    ),

  uploadDocument: (id: string, file: File): Promise<{ message: string; guest: Guest }> =>
    fetch(`/api/guests/${id}/documents`, {
      method: 'POST',
      credentials: 'include',
      body: (() => { const f = new FormData(); f.append('document', file); return f; })(),
    }).then(async r => {
      if (!r.ok) { const b = await r.json().catch(() => ({})); throw new Error(b.message || `Upload failed: ${r.status}`); }
      clearApiCache();
      return r.json();
    }),

  deleteDocument: (id: string, docId: string) =>
    request<{ message: string }>(`/api/guests/${id}/documents/${docId}`, { method: 'DELETE' }),

  cards: (id: string) => request<{ cards: GuestCard[] }>(`/api/guests/${id}/cards`).then((r) => r.cards),
  addCard: (id: string, card: GuestCardInput) =>
    request<{ card: GuestCard }>(`/api/guests/${id}/cards`, { method: 'POST', body: JSON.stringify(card) }).then((r) => r.card),
  makeCardDefault: (id: string, cardId: string) =>
    request<{ cards: GuestCard[] }>(`/api/guests/${id}/cards/${cardId}/default`, { method: 'PUT' }).then((r) => r.cards),
  removeCard: (id: string, cardId: string) =>
    request<{ message: string }>(`/api/guests/${id}/cards/${cardId}`, { method: 'DELETE' }),
};

/** A card kept on file for a guest. Only the last four digits are ever held, never the full number or security code. */
export interface GuestCard {
  _id: string;
  guestId: string;
  holderName: string;
  brand: string;
  last4: string;
  expiryMonth: number;
  expiryYear: number;
  isDefault: boolean;
}
export type GuestCardInput = Pick<GuestCard, 'holderName' | 'brand' | 'last4' | 'expiryMonth' | 'expiryYear'>;
export const CARD_BRANDS = ['Visa', 'Mastercard', 'American Express', 'UnionPay', 'JCB', 'Other'] as const;

// ─── Housekeeping API ─────────────────────────────────────────────────────────

export const housekeepingApi = {
  getAll: (category?: 'Housekeeping' | 'Maintenance') =>
    request<{ tasks: HousekeepingTask[] }>(`/api/housekeeping${category ? `?category=${category}` : ''}`),

  create: (data: {
    type: string;
    description: string;
    priority: HousekeepingTask['priority'];
    roomId: string;
    assignedTo?: string;
    dueDate?: string;
    category?: 'Housekeeping' | 'Maintenance';
  }) =>
    request<{ message: string; task: HousekeepingTask }>('/api/housekeeping', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  update: (id: string, data: Partial<HousekeepingTask>) =>
    request<{ message: string; task: HousekeepingTask }>(`/api/housekeeping/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  delete: (id: string) =>
    request<{ message: string }>(`/api/housekeeping/${id}`, { method: 'DELETE' }),
};

// ─── Inventory API ────────────────────────────────────────────────────────────

export const inventoryApi = {
  /** Stock-level counts and item types across the whole inventory. */
  getSummary: () =>
    request<{ total: number; inStock: number; low: number; critical: number; types: string[] }>('/api/inventory/summary', undefined, TTL.live),

  /** Every item, fetched a page at a time (the server caps a page at 200). */
  getEvery: async () => {
    const items: InventoryItem[] = [];
    for (let page = 1; ; page++) {
      const res = await inventoryApi.getAll(page, 200);
      items.push(...res.inventory);
      if (page >= res.pages) return items;
    }
  },

  getAll: (page = 1, limit = 20, search = '', type = '', sort?: { key: string; dir: 'asc' | 'desc' } | null) => {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (search) params.set('search', search);
    if (type && type !== 'all') params.set('type', type);
    if (sort) { params.set('sort', sort.key); params.set('dir', sort.dir); }
    return request<{ inventory: InventoryItem[]; total: number; page: number; pages: number }>(
      `/api/inventory?${params}`
    );
  },

  create: (data: Omit<InventoryItem, '_id'>) =>
    request<{ message: string; inventory: InventoryItem }>('/api/inventory', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  update: (id: string, data: Partial<InventoryItem>) =>
    request<{ message: string; inventory: InventoryItem }>(`/api/inventory/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  delete: (id: string) =>
    request<{ message: string }>(`/api/inventory/${id}`, { method: 'DELETE' }),

  recordMovement: (id: string, data: { kind: 'received' | 'used'; quantity: number; reason?: string }) =>
    request<{ message: string; inventory: InventoryItem; movement: StockMovement }>(`/api/inventory/${id}/movement`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getMovements: (id: string) =>
    request<{ movements: StockMovement[] }>(`/api/inventory/${id}/movements`),

  getCounts: () => request<{ counts: StockCountSummary[] }>('/api/inventory/counts'),

  getCount: (id: string) => request<{ count: StockCountSummary; lines: StockCountLine[] }>(`/api/inventory/counts/${id}`),

  createCount: (data: { note?: string; lines: { inventoryId: string; counted: number }[] }) =>
    request<{ message: string; count: { _id: string } }>('/api/inventory/counts', { method: 'POST', body: JSON.stringify(data) }),

  applyCount: (id: string) =>
    request<{ message: string; adjusted: number }>(`/api/inventory/counts/${id}/apply`, { method: 'POST' }),
};

export interface StockMovement {
  _id: string;
  kind: 'received' | 'used' | 'adjusted' | 'count';
  quantity: number;
  balanceAfter: number;
  reason: string;
  createdAt: string;
  by: string | null;
}

export interface StockCountSummary {
  _id: string;
  note: string;
  status: 'open' | 'applied';
  createdAt: string;
  appliedAt?: string | null;
  itemsCounted?: number;
  itemsWithVariance?: number;
  netValue?: number;
  shortValue?: number;
  countedBy?: string | null;
}

export interface StockCountLine {
  _id: string;
  inventoryId: string;
  code: string;
  name: string;
  type: string;
  expected: number;
  counted: number;
  unitPrice: number;
  variance: number;
  varianceValue: number;
}

// ─── Room Detail API (admin) ───────────────────────────────────────────────────

export const roomDetailApi = {
  getAll: () =>
    request<{ roomDetails: RoomDetail[] }>('/api/room-detail', undefined, TTL.reference),

  create: (data: Omit<RoomDetail, '_id'>) =>
    request<{ message: string; roomDetail: RoomDetail }>('/api/room-detail', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  update: (id: string, data: Partial<RoomDetail>) =>
    request<{ message: string; roomDetail: RoomDetail }>(`/api/room-detail/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  delete: (id: string) =>
    request<{ message: string }>(`/api/room-detail/${id}`, { method: 'DELETE' }),
};

// ─── Rates ─────────────────────────────────────────────────────────────────────

export type RatePlanKind = 'public' | 'corporate' | 'package' | 'member';
export type PackagePosting = 'per_night' | 'per_person' | 'per_stay';

export interface RatePlan {
  _id: string;
  code: string;
  name: string;
  description: string;
  kind: RatePlanKind;
  active: boolean;
  isDefault: boolean;
  packageIds: string[];
}

export interface Rate {
  _id: string;
  ratePlanId: string;
  roomTypeId: string;
  validFrom: string;
  validTo: string;
  /** 0 is Sunday, 6 is Saturday. */
  daysOfWeek: number[];
  price: number;
  extraAdult: number | null;
  minLos: number | null;
  maxLos: number | null;
  closed: boolean;
  closedToArrival: boolean;
  closedToDeparture: boolean;
}

export type RateInput = Partial<Omit<Rate, '_id' | 'ratePlanId'>> & { roomTypeId: string; validFrom: string; validTo: string; price: number };

export interface RoomPackage {
  _id: string;
  code: string;
  name: string;
  price: number;
  posting: PackagePosting;
  taxable: boolean;
}

export interface RateViolation { code: string; date: string; message: string }

export interface StayQuote {
  plan: { _id: string; code: string; name: string };
  roomType: { _id: string; name: string };
  nights: { stayDate: string; rate: number; base: number; extra: number; source: 'rate' | 'rack' | 'none' }[];
  total: number;
  violations: RateViolation[];
  packages: { packageId: string; description: string; quantity: number; unitPrice: number; total: number; taxable: boolean }[];
  grandTotal: number;
}

export interface AuditStayRef { id: string; reservationId: string; guest: string }
export interface AuditFigures {
  roomsAvailable: number; nightsSold: number; roomRevenue: number; occupancy: number; adr: number; revpar: number;
  arrivals: number; departures: number; noShows: number; payments: Record<string, number>;
}
export interface AuditPreview {
  businessDate: string;
  canRun: boolean;
  checks: { arrivalsNotCheckedIn: AuditStayRef[]; departuresNotCheckedOut: AuditStayRef[]; occupiedWithoutStay: { id: string; roomNumber: number }[] };
  figures: AuditFigures;
  lastRun: { businessDate: string; runAt: string; mode: 'auto' | 'manual' } | null;
}
export interface AuditRun {
  _id: string; businessDate: string; mode: 'auto' | 'manual'; runAt: string;
  runBy: { fname: string | null; lname: string | null } | null;
  summary: { figures: AuditFigures; unresolved: { arrivals: number; departures: number; rooms: number }; invoicesRefreshed: number };
}

export const nightAuditApi = {
  preview: () => request<AuditPreview>('/api/night-audit/preview'),
  history: () => request<{ runs: AuditRun[] }>('/api/night-audit'),
  run: (noShowIds: string[]) => request<{ run: AuditRun; businessDate: string }>('/api/night-audit', { method: 'POST', body: JSON.stringify({ noShowIds }) }),
};

export const companyApi = {
  list: (opts: { page?: number; limit?: number; search?: string; type?: string; active?: string; sort?: { key: string; dir: 'asc' | 'desc' } | null } = {}) => {
    const params = new URLSearchParams({ page: String(opts.page ?? 1), limit: String(opts.limit ?? 20) });
    if (opts.search) params.set('search', opts.search);
    if (opts.type) params.set('type', opts.type);
    if (opts.active) params.set('active', opts.active);
    if (opts.sort) { params.set('sort', opts.sort.key); params.set('dir', opts.sort.dir); }
    return request<{ companies: Company[]; total: number; page: number; pages: number }>(`/api/companies?${params}`);
  },
  create: (data: CompanyInput & { name: string }) =>
    request<{ company: Company }>('/api/companies', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: string, data: CompanyInput) =>
    request<{ company: Company }>(`/api/companies/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  remove: (id: string) => request<{ message: string }>(`/api/companies/${id}`, { method: 'DELETE' }),
  account: (id: string) => request<CompanyAccount>(`/api/companies/${id}/account`),
  aging: () => request<ArAging>('/api/ar-aging'),
  statementUrl: (id: string) => `/api/companies/${id}/statement.pdf`,
  sendStatement: (id: string) => request<{ message: string }>(`/api/companies/${id}/statement/send`, { method: 'POST', body: '{}' }),
  /** One bank transfer, spread over the company's oldest open invoices. */
  pay: (id: string, data: { amount: number; reference: string }) =>
    request<{ allocations: { invoiceId: string; invoiceNumber: string; amount: number }[]; account: CompanyAccount }>(`/api/companies/${id}/payments`, { method: 'POST', body: JSON.stringify(data) }),
};

export const rateApi = {
  plans: () => request<{ plans: RatePlan[] }>('/api/rate-plans'),
  createPlan: (data: { code: string; name: string; kind: RatePlanKind; description?: string }) =>
    request<{ plan: RatePlan }>('/api/rate-plans', { method: 'POST', body: JSON.stringify(data) }),
  updatePlan: (id: string, data: Partial<Pick<RatePlan, 'code' | 'name' | 'kind' | 'description' | 'active'>>) =>
    request<{ plan: RatePlan }>(`/api/rate-plans/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deletePlan: (id: string) => request<{ message: string }>(`/api/rate-plans/${id}`, { method: 'DELETE' }),
  setPlanPackages: (id: string, packageIds: string[]) =>
    request<{ packageIds: string[] }>(`/api/rate-plans/${id}/packages`, { method: 'PUT', body: JSON.stringify({ packageIds }) }),

  rates: (planId: string) => request<{ rates: Rate[] }>(`/api/rate-plans/${planId}/rates`),
  createRate: (planId: string, data: RateInput) =>
    request<{ rate: Rate }>(`/api/rate-plans/${planId}/rates`, { method: 'POST', body: JSON.stringify(data) }),
  updateRate: (id: string, data: Partial<RateInput>) =>
    request<{ rate: Rate }>(`/api/rates/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteRate: (id: string) => request<{ message: string }>(`/api/rates/${id}`, { method: 'DELETE' }),

  quote: (q: { roomType: string; ratePlan?: string; arrival: string; departure: string; adults: number }) => {
    const params = new URLSearchParams({ roomType: q.roomType, arrival: q.arrival, departure: q.departure, adults: String(q.adults) });
    if (q.ratePlan) params.set('ratePlan', q.ratePlan);
    return request<StayQuote>(`/api/rates/quote?${params}`);
  },

  packages: () => request<{ packages: RoomPackage[] }>('/api/packages'),
  createPackage: (data: Omit<RoomPackage, '_id'>) =>
    request<{ package: RoomPackage }>('/api/packages', { method: 'POST', body: JSON.stringify(data) }),
  updatePackage: (id: string, data: Partial<Omit<RoomPackage, '_id'>>) =>
    request<{ package: RoomPackage }>(`/api/packages/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deletePackage: (id: string) => request<{ message: string }>(`/api/packages/${id}`, { method: 'DELETE' }),
};

// ─── User Management API (admin) ──────────────────────────────────────────────

export const userApi = {
  getAll: () =>
    request<{ users: StaffUser[] }>('/api/users', undefined, TTL.list),

  create: (data: { fname: string; lname: string; email: string; password: string; role: string }) =>
    request<{ message: string; user: StaffUser }>('/api/users', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  update: (id: string, data: Partial<StaffUser> & { password?: string }) =>
    request<{ message: string; user: StaffUser }>(`/api/users/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  delete: (id: string) =>
    request<{ message: string }>(`/api/users/${id}`, { method: 'DELETE' }),

  invalidateSessions: (userId: string) =>
    request<{ message: string }>(`/auth/sessions/${userId}`, { method: 'DELETE' }),

  invalidateAllSessions: () =>
    request<{ message: string }>('/auth/sessions', { method: 'DELETE' }),
};

// ─── Calendar API ─────────────────────────────────────────────────────────────

export const calendarApi = {
  get: (start: string, end: string) =>
    request<{ rooms: CalendarRoom[]; unassigned: CalendarReservation[] }>(
      `/api/calendar?start=${start}&end=${end}`, undefined, TTL.live,
    ),
};

// ─── Staff list API (all authenticated users) ────────────────────────────────

export interface StaffMember {
  _id: string;
  fname: string;
  lname: string;
  role: string;
}

export const staffApi = {
  getList: () => request<{ staff: StaffMember[] }>('/api/staff', undefined, TTL.reference),
};

// ─── Notification API ─────────────────────────────────────────────────────────

export const notificationApi = {
  getAll: () =>
    request<{ notifications: NotificationItem[] }>('/api/notifications'),

  markRead: (id: string) =>
    request<{ message: string }>(`/api/notifications/${id}/read`, { method: 'PUT' }),

  markAllRead: () =>
    request<{ message: string }>('/api/notifications/read-all', { method: 'PUT' }),
};

// ─── Invoice API ──────────────────────────────────────────────────────────────

export type InvoiceStatus = 'draft' | 'sent' | 'partial' | 'paid' | 'void';
/** `online` payments arrive through a gateway; staff record the others by hand. */
export type PaymentMethod = 'cash' | 'card' | 'wallet' | 'bank_transfer' | 'online' | 'ota' | 'other';
export type DeskPaymentMethod = Exclude<PaymentMethod, 'online'>;

export interface InvoicePayment {
  _id: string;
  method: PaymentMethod;
  kind: 'payment' | 'refund';
  amount: number;
  reference: string;
  paidAt: string;
  isDeposit: boolean;
  provider?: string | null;
  cardBrand?: string | null;
  cardLast4?: string | null;
  approvalCode?: string | null;
  walletType?: string | null;
  refundOfId?: string | null;
  /** Set when Booking.com or Agoda collected the money: which one, and whether they have paid the hotel yet. */
  otaName?: string | null;
  payoutStatus?: 'pending' | 'received' | null;
  payoutReceivedAt?: string | null;
  payoutReference?: string | null;
  /** A photo or PDF of the slip or receipt. `url` is only set by the demo, which has no server to fetch it from. */
  receipt?: { originalName: string; uploadedAt: string; url?: string } | null;
  recordedBy?: { fname: string; lname: string } | null;
}

export interface DeskPaymentInput {
  method: DeskPaymentMethod;
  amount: number;
  reference?: string;
  isDeposit?: boolean;
  cardBrand?: string;
  cardLast4?: string;
  approvalCode?: string;
  walletType?: string;
}

export interface InvoiceLineItem {
  description: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

/** One bill of a stay (the guest's, or a company's), or a master folio that gathers several stays of a company. */
export interface FolioWindow {
  _id: string;
  reservationId: string | null;
  master: boolean;
  billTo: 'guest' | 'company';
  label: string;
  company: { _id: string; name: string } | null;
  roomBlock?: boolean;
  stays?: number;
  invoice: { _id: string; invoiceNumber: string; total: number; balance: number; amountPaid: number; status: InvoiceStatus } | null;
}

export interface Invoice {
  _id: string;
  invoiceNumber: string;
  /** Null on a master folio's invoice, which belongs to no single stay. */
  reservationId: (Reservation & { companyId?: string | null }) | string | null;
  guestId: Guest | string | null;
  window?: { _id: string; billTo: 'guest' | 'company'; label: string; master: boolean } | null;
  company?: { _id: string; name: string; billingEmail: string; billingContact: string } | null;
  lineItems: InvoiceLineItem[];
  subtotal: number;
  taxRate: number;
  taxAmount: number;
  sstRate?: number;
  sstAmount?: number;
  tourismTaxRate?: number;
  tourismTaxAmount?: number;
  total: number;
  status: InvoiceStatus;
  payments: InvoicePayment[];
  amountPaid: number;
  balance: number;
  dueDate?: string;
  notes?: string;
  sentAt?: string;
  createdAt: string;
}

export const invoiceApi = {
  getOrCreate: (reservationId: string) =>
    request<{ invoice: Invoice }>(`/api/invoices/reservation/${reservationId}`),

  forWindow: (windowId: string) =>
    request<{ invoice: Invoice }>(`/api/invoices/window/${windowId}`),

  recordPayment: (id: string, data: DeskPaymentInput) =>
    request<{ invoice: Invoice }>(`/api/invoices/${id}/payment`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  refund: (id: string, data: { paymentId: string; amount: number; reason: string }) =>
    request<{ invoice: Invoice; onlineRefundNeeded: boolean }>(`/api/invoices/${id}/refund`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  receiptUrl: (invoiceId: string, paymentId: string) => `/api/invoices/${invoiceId}/payments/${paymentId}/receipt`,

  uploadReceipt: (invoiceId: string, paymentId: string, file: File): Promise<{ invoice: Invoice }> =>
    fetch(`/api/invoices/${invoiceId}/payments/${paymentId}/receipt`, {
      method: 'POST',
      credentials: 'include',
      body: (() => { const f = new FormData(); f.append('receipt', file); return f; })(),
    }).then(async (r) => {
      if (!r.ok) { const b = await r.json().catch(() => ({})); throw new Error(b.message || `Upload failed: ${r.status}`); }
      clearApiCache();
      return r.json();
    }),

  deleteReceipt: (invoiceId: string, paymentId: string) =>
    request<{ invoice: Invoice }>(`/api/invoices/${invoiceId}/payments/${paymentId}/receipt`, { method: 'DELETE' }),

  send: (id: string) =>
    request<{ message: string; invoice: Invoice }>(`/api/invoices/${id}/send`, { method: 'POST' }),

  void: (id: string) =>
    request<{ invoice: Invoice }>(`/api/invoices/${id}/void`, { method: 'PUT' }),

  pdfUrl: (id: string) => `/api/invoices/${id}/pdf`,
};

// ─── Payment channels: pay links, gateways, card holds, deposits ──────────────

export interface PaymentLink {
  _id: string;
  token: string;
  amount: number;
  isDeposit: boolean;
  status: 'pending' | 'paid' | 'cancelled' | 'expired';
  provider?: string | null;
  providerRef?: string | null;
  sentTo?: string | null;
  expiresAt: string;
  paidAt?: string | null;
  payUrl: string;
}

export interface GatewayInfo {
  id: string;
  label: string;
  description: string;
  currencies: string[];
  configured: boolean;
  missing: string[];
  envNames: string[];
  webhookUrl: string | null;
}

export interface CardHold {
  _id: string;
  reservationId: string;
  amount: number;
  status: 'held' | 'released' | 'captured';
  capturedAmount: number;
  cardBrand?: string | null;
  cardLast4?: string | null;
  approvalCode?: string | null;
  walletType?: string | null;
  note?: string;
  createdAt: string;
}

export interface DepositSummary {
  type: 'percent' | 'fixed';
  percent: number;
  fixed: number;
  refundDays: number;
  required: number;
  paid: number;
  outstanding: number;
  invoiceId: string | null;
}

export interface DepositOutcome {
  action: 'none' | 'refunded' | 'forfeited' | 'online-refund-needed' | 'error';
  amount: number;
  onlineRefundAmount?: number;
  message?: string;
}

const post = (body?: unknown): RequestInit => ({ method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

export interface OtaPayout {
  paymentId: string;
  invoiceId: string;
  invoiceNumber: string;
  reservationCode: string;
  guestName: string;
  otaName: string;
  reference: string;
  amount: number;
  paidAt: string;
  payoutStatus: 'pending' | 'received';
  payoutReference?: string | null;
  payoutReceivedAt?: string | null;
}
export type OtaPayoutTotals = Record<string, { pending: number; received: number }>;

export interface ChannelPlatform {
  id: string;
  name: string;
  connected: boolean;
  missing: string[];
  envNames: string[];
  propertyLabel: string;
  bookingsUrl: string;
  imported: number;
  needsAttention: number;
  lastReceivedAt: string | null;
}
export interface ChannelOverview {
  platforms: ChannelPlatform[];
  recent: { id: string; platformName: string; platformBookingId: string; status: string; message: string; guestName: string | null; reservationCode: string | null }[];
}

export interface EmailStatus {
  connected: boolean;
  provider: 'resend' | 'smtp' | null;
  from: string | null;
  missing: string[];
  sender: { name: string; address: string };
  reminderHours: number;
  timeZone: string;
}

export interface EmailTemplate {
  key: string;
  kind: 'builtin' | 'custom';
  name: string;
  when: string;
  subject: string;
  body: string;
  enabled: boolean;
  customized: boolean;
  tokens: { token: string; description: string }[];
  blocks: string[];
  defaults: { subject: string; body: string };
}

export interface EmailTemplateInput { name?: string; subject: string; body: string; enabled?: boolean }

const json = (body: unknown): RequestInit => ({ body: JSON.stringify(body) });

export const emailApi = {
  status: () => request<EmailStatus>('/api/settings/email'),
  sendTest: (to: string) => request<{ message: string }>('/api/settings/email/test', { method: 'POST', ...json({ to }) }),
  saveSender: (name: string, address: string) => request<EmailStatus>('/api/settings/email-sender', { method: 'PUT', ...json({ name, address }) }),
  templates: () => request<{ templates: EmailTemplate[]; starter: EmailTemplate }>('/api/email-templates'),
  sendable: () => request<{ templates: { key: string; name: string; subject: string }[] }>('/api/email-templates/sendable', undefined, 30_000).then((r) => r.templates),
  create: (input: EmailTemplateInput) => request<{ template: EmailTemplate }>('/api/email-templates', { method: 'POST', ...json(input) }).then((r) => r.template),
  save: (key: string, input: EmailTemplateInput) => request<{ template: EmailTemplate }>(`/api/email-templates/${key}`, { method: 'PUT', ...json(input) }).then((r) => r.template),
  remove: (key: string) => request<{ deleted?: boolean; reset?: boolean }>(`/api/email-templates/${key}`, { method: 'DELETE' }),
  preview: (key: string, input: { subject: string; body: string }) => request<{ subject: string; html: string }>(`/api/email-templates/${key}/preview`, { method: 'POST', ...json(input) }),
  sendToGuest: (reservationId: string, templateKey: string) => request<{ message: string }>(`/api/reservation-list/${reservationId}/send-email`, { method: 'POST', ...json({ templateKey }) }),
};

export const channelApi = {
  overview: () => request<ChannelOverview>('/api/channels'),
};

export const paymentApi = {
  payouts: (status: 'pending' | 'received' | 'all' = 'pending') =>
    request<{ payouts: OtaPayout[]; totals: OtaPayoutTotals }>(`/api/payments/ota-payouts?status=${status}`),
  receivePayout: (invoiceId: string, paymentId: string, reference: string) =>
    request<{ invoice: Invoice }>(`/api/invoices/${invoiceId}/payments/${paymentId}/payout`, { method: 'PUT', body: JSON.stringify({ reference }) }),

  gateways: () => request<{ providers: GatewayInfo[] }>('/api/payments/providers'),

  /** What the guest can pay through right now (cards, wallets, online banking). Empty until a gateway is connected. */
  available: () => request<{ currency: string; currencySymbol: string; providers: { id: string; label: string; description: string }[] }>('/api/payments/available'),
  /** Opens a gateway checkout for the guest in front of you. The payment is recorded when the gateway confirms it. */
  payNow: (invoiceId: string, data: { provider: string; amount: number; deposit?: boolean }) =>
    request<{ url: string; link: PaymentLink }>(`/api/invoices/${invoiceId}/pay-now`, post(data)),

  links: (invoiceId: string) => request<{ links: PaymentLink[] }>(`/api/invoices/${invoiceId}/payment-links`),
  createLink: (invoiceId: string, data: { amount?: number; email?: string; expiresInHours?: number; deposit?: boolean }) =>
    request<{ link: PaymentLink }>(`/api/invoices/${invoiceId}/payment-links`, post(data)),
  cancelLink: (id: string) => request<{ link: PaymentLink }>(`/api/payment-links/${id}/cancel`, post()),

  holds: (reservationId: string) => request<{ holds: CardHold[] }>(`/api/reservation-list/${reservationId}/holds`),
  placeHold: (reservationId: string, data: { amount: number; cardBrand?: string; cardLast4?: string; approvalCode: string; walletType?: string; note?: string }) =>
    request<{ hold: CardHold }>(`/api/reservation-list/${reservationId}/holds`, post(data)),
  releaseHold: (id: string) => request<{ hold: CardHold }>(`/api/holds/${id}/release`, { method: 'PUT' }),
  captureHold: (id: string, amount?: number) =>
    request<{ hold: CardHold; invoice: Invoice }>(`/api/holds/${id}/capture`, { method: 'PUT', body: JSON.stringify({ amount }) }),

  deposit: (reservationId: string) => request<DepositSummary>(`/api/reservation-list/${reservationId}/deposit`),
};

// What the guest sees on the public pay page. These calls need no sign-in.
export interface PayPage {
  link: { status: PaymentLink['status']; amount: number; expiresAt: string; provider?: string | null };
  invoice: { invoiceNumber: string; total: number; balance: number; status: InvoiceStatus };
  hotel: { name: string; currency: string; currencySymbol: string };
  guestFirstName: string;
  providers: { id: string; label: string; description: string }[];
}

export const publicPayApi = {
  get: (token: string) => request<PayPage>(`/api/public/pay/${token}`),
  checkout: (token: string, provider: string) => request<{ url: string }>(`/api/public/pay/${token}/checkout`, post({ provider })),
  completeTest: (token: string, providerRef: string) => request<{ status: string }>(`/api/public/pay/${token}/sandbox-complete`, post({ providerRef })),
};

// ─── Activity Log API ─────────────────────────────────────────────────────────

export interface ActivityLogEntry {
  _id: string;
  userId: { _id: string; fname: string; lname: string; role: string } | null;
  action: string;
  description: string;
  entityType?: string;
  entityId?: string;
  method?: string | null;
  path?: string | null;
  statusCode?: number | null;
  approvalId?: string | null;
  createdAt: string;
}

export const activityApi = {
  getAll: (page = 1, limit = 50, filters: { entityType?: string; result?: string } = {}) => {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (filters.entityType) params.set('entityType', filters.entityType);
    if (filters.result) params.set('result', filters.result);
    return request<{ logs: ActivityLogEntry[]; total: number; page: number; pages: number }>(
      `/api/activity-log?${params}`
    );
  },
};

// ─── Approvals API ────────────────────────────────────────────────────────────

export interface ApprovalRequest {
  _id: string;
  label: string;
  summary: string;
  method: string;
  path: string;
  body: Record<string, unknown>;
  status: 'pending' | 'approved' | 'rejected' | 'failed';
  reviewNote?: string | null;
  resultStatus?: number | null;
  resultMessage?: string | null;
  createdAt: string;
  reviewedAt?: string | null;
  requestedBy: { _id: string; fname: string; lname: string };
  reviewedBy: { _id: string; fname: string; lname: string } | null;
}

export const approvalApi = {
  getAll: (status = '', page = 1, limit = 25) => {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (status) params.set('status', status);
    return request<{ approvals: ApprovalRequest[]; total: number; page: number; pages: number }>(`/api/approvals?${params}`);
  },
  pendingCount: () => request<{ count: number }>('/api/approvals/pending-count'),
  approve: (id: string) =>
    request<{ approval: ApprovalRequest; result: { status: number; message: string | null } }>(`/api/approvals/${id}/approve`, { method: 'POST' }),
  reject: (id: string, note: string) =>
    request<{ approval: ApprovalRequest }>(`/api/approvals/${id}/reject`, { method: 'POST', body: JSON.stringify({ note }) }),
};

// ─── Hotel Settings API ───────────────────────────────────────────────────────

export interface HotelSettings {
  _id?: string;
  name: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  checkInTime: string;
  checkOutTime: string;
  taxRate: number;
  sstRate?: number;
  tourismTaxPerNight?: number;
  currency: string;
  currencySymbol: string;
  taxId?: string;
  eInvoiceClassification?: string;
  bankName?: string;
  bankAccountName?: string;
  bankAccountNumber?: string;
  depositPercent?: number;
  depositType?: 'percent' | 'fixed';
  depositFixed?: number;
  depositRefundDays?: number;
}

export const hotelSettingsApi = {
  get: () => request<{ settings: HotelSettings }>('/api/settings/hotel', undefined, TTL.reference),
  update: (data: Partial<HotelSettings>) =>
    request<{ message: string; settings: HotelSettings }>('/api/settings/hotel', {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
};

// ─── Announcements API ────────────────────────────────────────────────────────

export interface Announcement {
  _id: string;
  authorId: { _id: string; fname: string; lname: string } | null;
  title: string;
  content: string;
  pinned: boolean;
  createdAt: string;
}

export const announcementApi = {
  getAll: () => request<{ announcements: Announcement[] }>('/api/announcements'),
  create: (data: { title: string; content: string; pinned?: boolean }) =>
    request<{ message: string; announcement: Announcement }>('/api/announcements', {
      method: 'POST', body: JSON.stringify(data),
    }),
  update: (id: string, data: Partial<Announcement>) =>
    request<{ message: string; announcement: Announcement }>(`/api/announcements/${id}`, {
      method: 'PUT', body: JSON.stringify(data),
    }),
  delete: (id: string) =>
    request<{ message: string }>(`/api/announcements/${id}`, { method: 'DELETE' }),
};

// ─── Shifts API ───────────────────────────────────────────────────────────────

export interface Shift {
  _id: string;
  userId: { _id: string; fname: string; lname: string; role: string } | null;
  date: string;
  startTime: string;
  endTime: string;
  department: string;
  notes: string;
  createdAt: string;
}

export const shiftApi = {
  getAll: (start?: string, end?: string) =>
    request<{ shifts: Shift[] }>(`/api/shifts${start ? `?start=${start}&end=${end}` : ''}`),
  create: (data: { userId: string; date: string; startTime: string; endTime: string; department: string; notes?: string }) =>
    request<{ message: string; shift: Shift }>('/api/shifts', {
      method: 'POST', body: JSON.stringify(data),
    }),
  update: (id: string, data: Partial<Shift>) =>
    request<{ message: string; shift: Shift }>(`/api/shifts/${id}`, {
      method: 'PUT', body: JSON.stringify(data),
    }),
  delete: (id: string) => request<{ message: string }>(`/api/shifts/${id}`, { method: 'DELETE' }),
};

// ─── Analytics API ────────────────────────────────────────────────────────────

export const analyticsApi = {
  getOccupancyTrend: (period?: '30d' | '90d') =>
    request<{ trend: Array<{ date: string; occupied: number; total: number; rate: number }> }>(
      `/api/analytics/occupancy-trend${period ? `?period=${period}` : ''}`, undefined, TTL.reference,
    ),
  getRevenueByType: () =>
    request<{ breakdown: Array<{ name: string; revenue: number; count: number }> }>(
      '/api/analytics/revenue-by-type', undefined, TTL.reference,
    ),
  getKPIs: (period?: '30d' | '90d' | 'all') =>
    request<{
      totalRevenue: number; totalBookings: number; totalNights: number;
      revPAR: number; adr: number; avgStay: number;
      occupancyRate: number; occupiedRooms: number; totalRooms: number;
      currencySymbol: string;
    }>(`/api/analytics/kpis${period ? `?period=${period}` : ''}`, undefined, TTL.reference),
  getRevenueTrend: (period?: '30d' | '90d') =>
    request<{ trend: Array<{ date: string; revenue: number; bookings: number }> }>(
      `/api/analytics/revenue-trend${period ? `?period=${period}` : ''}`, undefined, TTL.reference,
    ),
  getBookingChannels: () =>
    request<{ channels: Array<{ channel: string; count: number; revenue: number }> }>(
      '/api/analytics/booking-channels', undefined, TTL.reference,
    ),
  getMonthlySummary: () =>
    request<{ summary: Array<{ month: string; revenue: number; bookings: number; nights: number }> }>(
      '/api/analytics/monthly', undefined, TTL.reference,
    ),
};

// ─── Folio API ────────────────────────────────────────────────────────────────

export interface FolioCharge {
  _id: string;
  reservationId: string;
  description: string;
  amount: number;
  category: string;
  /** The window it is billed in; null means the guest's. */
  windowId?: string | null;
  addedBy?: { fname: string; lname: string } | null;
  createdAt: string;
}

export const folioApi = {
  getAll: (reservationId: string) =>
    request<{ charges: FolioCharge[]; total: number }>(`/api/folio?reservationId=${reservationId}`),

  add: (data: { reservationId: string; description: string; amount: number; category?: string }) =>
    request<{ charge: FolioCharge }>('/api/folio', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  delete: (id: string) =>
    request<{ message: string }>(`/api/folio/${id}`, { method: 'DELETE' }),
};

export const folioWindowApi = {
  list: (reservationId: string) => request<{ windows: FolioWindow[] }>(`/api/folio-windows?reservationId=${reservationId}`),
  masters: (companyId: string) => request<{ windows: FolioWindow[] }>(`/api/folio-windows?companyId=${companyId}`),
  addCompany: (reservationId: string, companyId: string) =>
    request<{ window: FolioWindow }>('/api/folio-windows', { method: 'POST', body: JSON.stringify({ reservationId, companyId }) }),
  addMaster: (companyId: string, label: string) =>
    request<{ window: FolioWindow }>('/api/folio-windows', { method: 'POST', body: JSON.stringify({ companyId, label }) }),
  remove: (id: string) => request<{ message: string }>(`/api/folio-windows/${id}`, { method: 'DELETE' }),
  moveCharge: (chargeId: string, windowId: string) =>
    request<{ message?: string }>(`/api/folio/${chargeId}/move`, { method: 'POST', body: JSON.stringify({ windowId }) }),
  splitCharge: (chargeId: string, amount: number, windowId: string) =>
    request<{ message?: string }>(`/api/folio/${chargeId}/split`, { method: 'POST', body: JSON.stringify({ amount, windowId }) }),
  transferToCompany: (reservationId: string) =>
    request<{ windows: FolioWindow[] }>(`/api/reservation-list/${reservationId}/transfer-to-company`, { method: 'POST', body: '{}' }),
  moveRoom: (reservationId: string, windowId: string) =>
    request<{ message?: string }>(`/api/reservation-list/${reservationId}/room-window`, { method: 'PUT', body: JSON.stringify({ windowId }) }),
};

// ─── Maintenance API ──────────────────────────────────────────────────────────

export type TicketStatus   = 'open' | 'in_progress' | 'resolved' | 'closed';
export type TicketPriority = 'low' | 'medium' | 'high' | 'urgent';
export type TicketCategory = 'plumbing' | 'electrical' | 'hvac' | 'furniture' | 'appliance' | 'cleaning' | 'other';

export interface MaintenanceTicket {
  _id: string;
  ticketNumber: string;
  roomId?: { _id: string; roomNumber: number; roomStatus: string } | null;
  title: string;
  description: string;
  category: TicketCategory;
  priority: TicketPriority;
  status: TicketStatus;
  reportedBy?: { fname: string; lname: string } | null;
  assignedTo?: { fname: string; lname: string } | null;
  resolutionNotes: string;
  resolvedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TicketStats {
  open: number;
  in_progress: number;
  resolved: number;
  urgent: number;
}

export const maintenanceApi = {
  getAll: (params?: { status?: string; priority?: string; category?: string; roomId?: string; page?: number; limit?: number; sort?: { key: string; dir: 'asc' | 'desc' } | null }) => {
    const q = new URLSearchParams();
    if (params?.sort) { q.set('sort', params.sort.key); q.set('dir', params.sort.dir); }
    if (params?.status)   q.set('status',   params.status);
    if (params?.priority) q.set('priority', params.priority);
    if (params?.category) q.set('category', params.category);
    if (params?.roomId)   q.set('roomId',   params.roomId);
    if (params?.page)     q.set('page',     String(params.page));
    if (params?.limit)    q.set('limit',    String(params.limit));
    return request<{ tickets: MaintenanceTicket[]; total: number; pages: number; page: number }>(
      `/api/maintenance?${q.toString()}`
    );
  },

  getStats: () => request<TicketStats>('/api/maintenance/stats'),

  create: (data: {
    title: string;
    description?: string;
    category?: TicketCategory;
    priority?: TicketPriority;
    roomId?: string;
    assignedTo?: string;
  }) => request<{ ticket: MaintenanceTicket }>('/api/maintenance', {
    method: 'POST',
    body: JSON.stringify(data),
  }),

  update: (id: string, data: Partial<{
    title: string;
    description: string;
    category: TicketCategory;
    priority: TicketPriority;
    status: TicketStatus;
    assignedTo: string | null;
    resolutionNotes: string;
  }>) => request<{ ticket: MaintenanceTicket }>(`/api/maintenance/${id}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  }),

  delete: (id: string) => request<{ message: string }>(`/api/maintenance/${id}`, { method: 'DELETE' }),
};
