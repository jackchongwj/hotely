import {
  pgTable,
  pgSequence,
  uuid,
  text,
  integer,
  doublePrecision,
  boolean,
  timestamp,
  index,
} from 'drizzle-orm/pg-core';

// ─── Sequences (replace the hand-rolled Mongo `Counter` collection) ───────────
// Prefix + zero-padding (e.g. "C0001", "R0001", "INV-0001") is applied in
// application code at the call site, same as it was with Counter.
export const customerIdSeq = pgSequence('customer_id_seq', { startWith: 10 });
export const reservationIdSeq = pgSequence('reservation_id_seq', { startWith: 15 });
export const invoiceIdSeq = pgSequence('invoice_id_seq', { startWith: 1 });

// ─── Users / auth ──────────────────────────────────────────────────────────────

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  fname: text('fname').notNull(),
  lname: text('lname').notNull(),
  email: text('email').notNull().unique(),
  password: text('password').notNull(),
  role: text('role').notNull(), // 'User' | 'Administrator' — no DB enum, matches Mongoose (no enum was declared either)
  loginAttempts: integer('login_attempts').default(0),
  lockUntil: timestamp('lock_until', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
});

export const refreshTokens = pgTable('refresh_tokens', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id),
  token: text('token').notNull(),
  expires: timestamp('expires', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
}, (t) => ({
  // Mongo used a TTL index to auto-expire rows; there's no Postgres equivalent.
  // The existing midnight cron sweep (index.js) already deletes all refresh
  // tokens daily, so behavior is preserved without a sweeper. Index kept for
  // the same query shape Mongo had.
  expiresIdx: index('refresh_tokens_expires_idx').on(t.expires),
}));

// ─── Guests ─────────────────────────────────────────────────────────────────────

export const guests = pgTable('guests', {
  id: uuid('id').defaultRandom().primaryKey(),
  customerId: text('customer_id').notNull().unique(),
  firstName: text('first_name').notNull(),
  lastName: text('last_name').notNull(),
  phone: text('phone').notNull(),
  email: text('email').notNull(), // not unique in Mongo either
  identification: text('identification').notNull(),
  dateOfBirth: timestamp('date_of_birth', { withTimezone: true }).notNull(),
  nationality: text('nationality').notNull(),
  address: text('address').notNull(),
  notes: text('notes').default(''),
  isDeleted: boolean('is_deleted').default(false),
}, (t) => ({
  isDeletedIdx: index('guests_is_deleted_idx').on(t.isDeleted),
  emailIdx: index('guests_email_idx').on(t.email),
  nameIdx: index('guests_name_idx').on(t.firstName, t.lastName),
  identificationIdx: index('guests_identification_idx').on(t.identification),
}));

// Child table for Guest.documents[] (inline embedded array in Mongo)
export const guestDocuments = pgTable('guest_documents', {
  id: uuid('id').defaultRandom().primaryKey(),
  guestId: uuid('guest_id').notNull().references(() => guests.id, { onDelete: 'cascade' }),
  filename: text('filename'),
  originalName: text('original_name'),
  uploadedAt: timestamp('uploaded_at', { withTimezone: true }).defaultNow(),
});

// ─── Rooms ──────────────────────────────────────────────────────────────────────

export const roomDetails = pgTable('room_details', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  description: text('description'),
  price: doublePrecision('price'),
});

export const rooms = pgTable('rooms', {
  id: uuid('id').defaultRandom().primaryKey(),
  roomNumber: integer('room_number').notNull().unique(),
  roomTypeId: uuid('room_type_id').notNull().references(() => roomDetails.id),
  roomStatus: text('room_status').notNull().default('Vacant'), // Vacant | Occupied | Maintenance | Out Of Order
  // Circular refs — housekeeping and reservations are declared later in this
  // file; the lazy `() => table.column` form resolves once the whole module
  // has finished evaluating, which is how Drizzle supports mutual FKs.
  housekeepingId: uuid('housekeeping_id').references(() => housekeeping.id),
  currentReservationId: uuid('current_reservation_id').references(() => reservations.id),
  isDeleted: boolean('is_deleted').default(false),
}, (t) => ({
  isDeletedIdx: index('rooms_is_deleted_idx').on(t.isDeleted),
}));

export const housekeeping = pgTable('housekeeping', {
  id: uuid('id').defaultRandom().primaryKey(),
  type: text('type').notNull(),
  description: text('description').notNull(),
  status: text('status').notNull(), // Pending | In Progress | Completed
  priority: text('priority').notNull(), // Low | Medium | High
  assignedToId: uuid('assigned_to_id').references(() => users.id),
  createdDate: timestamp('created_date', { withTimezone: true }).defaultNow(),
  dueDate: timestamp('due_date', { withTimezone: true }),
  completedDate: timestamp('completed_date', { withTimezone: true }),
  roomId: uuid('room_id').notNull().references(() => rooms.id),
  category: text('category').default('Housekeeping'), // Housekeeping | Maintenance
});

// ─── Reservations ────────────────────────────────────────────────────────────

export const reservations = pgTable('reservations', {
  id: uuid('id').defaultRandom().primaryKey(),
  reservationId: text('reservation_id').notNull(), // business key "R0001" — NOT unique in Mongo, ported as-is
  customerId: uuid('customer_id').notNull().references(() => guests.id),
  numAdults: integer('num_adults').notNull(),
  numChildren: integer('num_children'),
  arrivalDate: timestamp('arrival_date', { withTimezone: true }).notNull(),
  departureDate: timestamp('departure_date', { withTimezone: true }).notNull(),
  daysOfStay: integer('days_of_stay').notNull(),
  roomTypeId: uuid('room_type_id').references(() => roomDetails.id),
  bookingChannel: text('booking_channel').notNull(),
  checkedIn: boolean('checked_in').default(false),
  checkedOut: boolean('checked_out').default(false),
  cancelled: boolean('cancelled').default(false),
  roomId: uuid('room_id').references(() => rooms.id),
  earlyCheckIn: boolean('early_check_in').default(false),
  lateCheckOut: boolean('late_check_out').default(false),
  noShow: boolean('no_show').default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  modifiedAt: timestamp('modified_at', { withTimezone: true }).defaultNow(),
}, (t) => ({
  availabilityIdx: index('reservations_availability_idx').on(t.roomTypeId, t.cancelled, t.arrivalDate, t.departureDate),
  customerIdx: index('reservations_customer_idx').on(t.customerId),
  statusIdx: index('reservations_status_idx').on(t.checkedIn, t.checkedOut, t.cancelled),
  arrivalIdx: index('reservations_arrival_idx').on(t.arrivalDate),
  departureIdx: index('reservations_departure_idx').on(t.departureDate),
}));

// ─── Billing ────────────────────────────────────────────────────────────────────

export const invoices = pgTable('invoices', {
  id: uuid('id').defaultRandom().primaryKey(),
  invoiceNumber: text('invoice_number').unique(), // "INV-0001" — not required in Mongo, ported nullable
  reservationId: uuid('reservation_id').notNull().unique().references(() => reservations.id),
  guestId: uuid('guest_id').references(() => guests.id),
  subtotal: doublePrecision('subtotal').notNull(),
  taxRate: doublePrecision('tax_rate').default(0),
  taxAmount: doublePrecision('tax_amount').default(0),
  total: doublePrecision('total').notNull(),
  status: text('status').default('draft'), // draft | sent | partial | paid | void
  amountPaid: doublePrecision('amount_paid').default(0),
  balance: doublePrecision('balance').notNull(),
  dueDate: timestamp('due_date', { withTimezone: true }),
  notes: text('notes').default(''),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
}, (t) => ({
  statusIdx: index('invoices_status_idx').on(t.status),
}));

// Invoice.lineItems[] — embedded, `_id: false` in Mongo, no refs inside.
// `position` preserves the original array order.
export const invoiceLineItems = pgTable('invoice_line_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  invoiceId: uuid('invoice_id').notNull().references(() => invoices.id, { onDelete: 'cascade' }),
  position: integer('position').notNull().default(0),
  description: text('description').notNull(),
  quantity: doublePrecision('quantity').notNull(),
  unitPrice: doublePrecision('unit_price').notNull(),
  total: doublePrecision('total').notNull(),
});

// Invoice.payments[] — embedded WITH its own `_id` and a `ref: 'User'` inside
// (populated via `payments.recordedBy`), so this must be a real child table.
export const invoicePayments = pgTable('invoice_payments', {
  id: uuid('id').defaultRandom().primaryKey(),
  invoiceId: uuid('invoice_id').notNull().references(() => invoices.id, { onDelete: 'cascade' }),
  method: text('method').notNull(), // cash | card | ewallet | bank_transfer | other
  amount: doublePrecision('amount').notNull(),
  reference: text('reference').default(''),
  paidAt: timestamp('paid_at', { withTimezone: true }).defaultNow(),
  recordedById: uuid('recorded_by_id').references(() => users.id),
});

export const folios = pgTable('folios', {
  id: uuid('id').defaultRandom().primaryKey(),
  reservationId: uuid('reservation_id').notNull().references(() => reservations.id),
  description: text('description').notNull(),
  amount: doublePrecision('amount').notNull(),
  category: text('category').default('Other'), // Room Service | Minibar | Laundry | Parking | Phone | Spa | Other
  addedById: uuid('added_by_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
}, (t) => ({
  reservationIdx: index('folios_reservation_idx').on(t.reservationId),
}));

// ─── Operations ─────────────────────────────────────────────────────────────────

export const maintenanceTickets = pgTable('maintenance_tickets', {
  id: uuid('id').defaultRandom().primaryKey(),
  ticketNumber: text('ticket_number').unique(), // no generator wired up in Mongo either — ported as-is
  roomId: uuid('room_id').references(() => rooms.id),
  title: text('title').notNull(),
  description: text('description').default(''),
  category: text('category').default('other'), // plumbing | electrical | hvac | furniture | appliance | cleaning | other
  priority: text('priority').default('medium'), // low | medium | high | urgent
  status: text('status').default('open'), // open | in_progress | resolved | closed
  reportedById: uuid('reported_by_id').references(() => users.id),
  assignedToId: uuid('assigned_to_id').references(() => users.id),
  resolutionNotes: text('resolution_notes').default(''),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
}, (t) => ({
  statusPriorityIdx: index('maintenance_tickets_status_priority_idx').on(t.status, t.priority),
  roomIdx: index('maintenance_tickets_room_idx').on(t.roomId),
}));

export const inventory = pgTable('inventory', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  type: text('type').notNull(),
  amount: doublePrecision('amount').notNull(),
  price: doublePrecision('price').notNull(),
});

export const shifts = pgTable('shifts', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id),
  date: timestamp('date', { withTimezone: true }).notNull(),
  startTime: text('start_time').notNull(), // "HH:MM" string, same as Mongo
  endTime: text('end_time').notNull(),
  department: text('department').default('Front Desk'),
  notes: text('notes').default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
}, (t) => ({
  dateIdx: index('shifts_date_idx').on(t.date),
}));

// ─── Logging / messaging ─────────────────────────────────────────────────────

export const activityLogs = pgTable('activity_logs', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').references(() => users.id),
  action: text('action').notNull(),
  description: text('description').notNull(),
  entityType: text('entity_type'),
  entityId: text('entity_id'), // untyped polymorphic ref (stringified ObjectId in Mongo) — no real FK, ported as text
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
}, (t) => ({
  createdAtIdx: index('activity_logs_created_at_idx').on(t.createdAt),
}));

export const errorLogs = pgTable('error_logs', {
  id: uuid('id').defaultRandom().primaryKey(),
  statusCode: integer('status_code').notNull(),
  message: text('message').notNull(),
  timestamp: timestamp('timestamp', { withTimezone: true }).defaultNow(),
});

export const announcements = pgTable('announcements', {
  id: uuid('id').defaultRandom().primaryKey(),
  authorId: uuid('author_id').notNull().references(() => users.id),
  title: text('title').notNull(),
  content: text('content').notNull(),
  pinned: boolean('pinned').default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
});

export const messages = pgTable('messages', {
  id: uuid('id').defaultRandom().primaryKey(),
  fromId: uuid('from_id').notNull().references(() => users.id),
  channel: text('channel').notNull(), // 'all' | 'dm_<id1>_<id2>'
  content: text('content').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
});

export const notifications = pgTable('notifications', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id),
  type: text('type').notNull(), // 'new_booking' | 'check_in' | 'check_out'
  title: text('title').notNull(),
  message: text('message').notNull(),
  link: text('link'),
  read: boolean('read').default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
});

// ─── Settings (singleton row) ─────────────────────────────────────────────────

export const hotelSettings = pgTable('hotel_settings', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').default('Hotel Admin'),
  address: text('address').default(''),
  phone: text('phone').default(''),
  email: text('email').default(''),
  website: text('website').default(''),
  checkInTime: text('check_in_time').default('14:00'),
  checkOutTime: text('check_out_time').default('11:00'),
  taxRate: doublePrecision('tax_rate').default(0),
  currency: text('currency').default('USD'),
  currencySymbol: text('currency_symbol').default('$'),
  bankName: text('bank_name').default('Maybank'),
  bankAccountName: text('bank_account_name').default(''),
  bankAccountNumber: text('bank_account_number').default(''),
});
