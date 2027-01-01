import {
  pgTable,
  pgSequence,
  uuid,
  text,
  integer,
  doublePrecision,
  date,
  boolean,
  timestamp,
  jsonb,
  index,
  primaryKey,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

// ─── Sequences ───────────
// Prefix + zero-padding (e.g. "C0001", "R0001", "INV-0001") is applied in
// application code at the call site.
export const customerIdSeq = pgSequence('customer_id_seq', { startWith: 10 });
export const reservationIdSeq = pgSequence('reservation_id_seq', { startWith: 15 });
export const invoiceIdSeq = pgSequence('invoice_id_seq', { startWith: 1 });
export const maintenanceTicketIdSeq = pgSequence('maintenance_ticket_id_seq', { startWith: 1 });

// ─── Users / auth ──────────────────────────────────────────────────────────────

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  fname: text('fname').notNull(),
  lname: text('lname').notNull(),
  email: text('email').notNull().unique(),
  password: text('password').notNull(),
  role: text('role').notNull(), // 'User' | 'Administrator' — no DB enum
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
  // Expired rows are cleared by the midnight cron sweep (index.js).
  expiresIdx: index('refresh_tokens_expires_idx').on(t.expires),
}));

// ─── Guests ─────────────────────────────────────────────────────────────────────

export const guests = pgTable('guests', {
  id: uuid('id').defaultRandom().primaryKey(),
  customerId: text('customer_id').notNull().unique(),
  firstName: text('first_name').notNull(),
  lastName: text('last_name').notNull(),
  phone: text('phone').notNull(),
  email: text('email').notNull(), // not unique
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

// Child table for Guest.documents[]
export const guestDocuments = pgTable('guest_documents', {
  id: uuid('id').defaultRandom().primaryKey(),
  guestId: uuid('guest_id').notNull().references(() => guests.id, { onDelete: 'cascade' }),
  filename: text('filename'),
  originalName: text('original_name'),
  uploadedAt: timestamp('uploaded_at', { withTimezone: true }).defaultNow(),
});

// A card a guest has given the hotel to keep on file. Only what is safe to store: never the full number or the security code.
export const guestCards = pgTable('guest_cards', {
  id: uuid('id').defaultRandom().primaryKey(),
  guestId: uuid('guest_id').notNull().references(() => guests.id, { onDelete: 'cascade' }),
  holderName: text('holder_name').notNull(),
  brand: text('brand').notNull(),
  last4: text('last4').notNull(),
  expiryMonth: integer('expiry_month').notNull(),
  expiryYear: integer('expiry_year').notNull(),
  isDefault: boolean('is_default').notNull().default(false),
  addedById: uuid('added_by_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
}, (t) => ({
  guestIdx: index('guest_cards_guest_idx').on(t.guestId),
}));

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
  reservationId: text('reservation_id').notNull(), // business key "R0001" — NOT unique
  customerId: uuid('customer_id').notNull().references(() => guests.id),
  numAdults: integer('num_adults').notNull(),
  numChildren: integer('num_children'),
  arrivalDate: timestamp('arrival_date', { withTimezone: true }).notNull(),
  departureDate: timestamp('departure_date', { withTimezone: true }).notNull(),
  daysOfStay: integer('days_of_stay').notNull(),
  roomTypeId: uuid('room_type_id').references(() => roomDetails.id),
  ratePlanId: uuid('rate_plan_id').references(() => ratePlans.id),
  companyId: uuid('company_id').references(() => companies.id),
  roomWindowId: uuid('room_window_id').references(() => folioWindows.id, { onDelete: 'set null' }), // the window billed for the room block; null = the guest's
  // The plan's packages as they were when it was booked: null on a stay booked before this was kept (read from the plan instead).
  packageLines: jsonb('package_lines'),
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
  companyIdx: index('reservations_company_idx').on(t.companyId),
}));

// The price of each night of a stay, fixed when the night was booked, so repricing a room type never rewrites a booking.
export const reservationNights = pgTable('reservation_nights', {
  id: uuid('id').defaultRandom().primaryKey(),
  reservationId: uuid('reservation_id').notNull().references(() => reservations.id, { onDelete: 'cascade' }),
  stayDate: date('stay_date', { mode: 'string' }).notNull(),
  rate: doublePrecision('rate').notNull(),
  ratePlanId: uuid('rate_plan_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
}, (t) => ({
  nightUnique: uniqueIndex('reservation_nights_unique').on(t.reservationId, t.stayDate),
  dateIdx: index('reservation_nights_date_idx').on(t.stayDate),
}));

// ─── Rates ──────────────────────────────────────────────────────────────────────

// A way of selling rooms (best available, corporate, member...). Exactly one plan is the default; it falls back to each room type's rack price.
export const ratePlans = pgTable('rate_plans', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  kind: text('kind').notNull().default('public'),
  active: boolean('active').notNull().default(true),
  isDefault: boolean('is_default').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
}, (t) => ({
  oneDefault: uniqueIndex('rate_plans_one_default').on(t.isDefault).where(sql`${t.isDefault}`),
}));

// Something sold alongside the room (breakfast, airport transfer). A rate plan offers some; the invoice gets a line for each.
export const packages = pgTable('packages', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  price: doublePrecision('price').notNull(),
  posting: text('posting').notNull().default('per_night'),
  taxable: boolean('taxable').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
});

export const ratePlanPackages = pgTable('rate_plan_packages', {
  ratePlanId: uuid('rate_plan_id').notNull().references(() => ratePlans.id, { onDelete: 'cascade' }),
  packageId: uuid('package_id').notNull().references(() => packages.id, { onDelete: 'cascade' }),
}, (t) => ({
  pk: primaryKey({ columns: [t.ratePlanId, t.packageId] }),
}));

// The price of a room type under a plan for a range of dates and weekdays (dow_mask: bit 0 Sunday ... bit 6 Saturday), with its restrictions.
export const rates = pgTable('rates', {
  id: uuid('id').defaultRandom().primaryKey(),
  ratePlanId: uuid('rate_plan_id').notNull().references(() => ratePlans.id, { onDelete: 'cascade' }),
  roomTypeId: uuid('room_type_id').notNull().references(() => roomDetails.id, { onDelete: 'cascade' }),
  validFrom: date('valid_from', { mode: 'string' }).notNull(),
  validTo: date('valid_to', { mode: 'string' }).notNull(),
  dowMask: integer('dow_mask').notNull().default(127),
  price: doublePrecision('price').notNull(),
  extraAdult: doublePrecision('extra_adult'),
  minLos: integer('min_los'),
  maxLos: integer('max_los'),
  closed: boolean('closed').notNull().default(false),
  closedToArrival: boolean('closed_to_arrival').notNull().default(false),
  closedToDeparture: boolean('closed_to_departure').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
}, (t) => ({
  lookupIdx: index('rates_plan_room_idx').on(t.ratePlanId, t.roomTypeId),
}));

// ─── Billing ────────────────────────────────────────────────────────────────────

export const invoices = pgTable('invoices', {
  id: uuid('id').defaultRandom().primaryKey(),
  invoiceNumber: text('invoice_number').unique(), // "INV-0001", nullable
  windowId: uuid('window_id').unique().references(() => folioWindows.id, { onDelete: 'set null' }), // null on an invoice made before windows existed: it counts as the guest's
  reservationId: uuid('reservation_id').references(() => reservations.id), // the stay it is about; null on a master folio's invoice
  guestId: uuid('guest_id').references(() => guests.id),
  subtotal: doublePrecision('subtotal').notNull(),
  taxRate: doublePrecision('tax_rate').default(0),
  taxAmount: doublePrecision('tax_amount').default(0),
  sstRate: doublePrecision('sst_rate').default(0),
  sstAmount: doublePrecision('sst_amount').default(0),
  tourismTaxRate: doublePrecision('tourism_tax_rate').default(0), // per room per night, 0 when the guest is exempt
  tourismTaxAmount: doublePrecision('tourism_tax_amount').default(0),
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
  reservationIdx: index('invoices_reservation_idx').on(t.reservationId),
}));

// Invoice.lineItems[] — no refs inside.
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
  method: text('method').notNull(), // the channel: cash | card | wallet | bank_transfer | online | other
  kind: text('kind').notNull().default('payment'), // payment | refund (refund rows are positive amounts)
  status: text('status').notNull().default('succeeded'), // succeeded | failed
  amount: doublePrecision('amount').notNull(),
  reference: text('reference').default(''),
  isDeposit: boolean('is_deposit').notNull().default(false),
  provider: text('provider'),            // billplz | stripe | sandbox, for online payments
  providerRef: text('provider_ref'),     // the provider's id for the bill or session
  cardBrand: text('card_brand'),         // Visa, Mastercard, ... as printed on the terminal slip
  cardLast4: text('card_last4'),
  approvalCode: text('approval_code'),
  walletType: text('wallet_type'),       // Apple Pay | Google Pay | Samsung Pay | other
  refundOfId: uuid('refund_of_id'),
  otaName: text('ota_name'),                       // Booking.com | Agoda, for payments the platform collected
  payoutStatus: text('payout_status'),             // pending | received: has the platform paid the hotel yet
  payoutReceivedAt: timestamp('payout_received_at', { withTimezone: true }),
  payoutReference: text('payout_reference'),       // the bank reference of the platform's transfer
  receiptFilename: text('receipt_filename'),       // a photo or PDF of the slip, transfer or receipt
  receiptOriginalName: text('receipt_original_name'),
  receiptUploadedAt: timestamp('receipt_uploaded_at', { withTimezone: true }),
  paidAt: timestamp('paid_at', { withTimezone: true }).defaultNow(),
  recordedById: uuid('recorded_by_id').references(() => users.id),
}, (t) => ({
  // A provider reports each payment once; this makes a replayed webhook harmless.
  providerPaymentIdx: uniqueIndex('invoice_payments_provider_ref_idx').on(t.provider, t.providerRef, t.kind),
}));

// Bookings that arrived from Booking.com or Agoda. One row per platform booking, so a repeated delivery is
// recognised and a failure (unknown room type, no availability) stays visible until staff deal with it.
export const channelBookings = pgTable('channel_bookings', {
  id: uuid('id').defaultRandom().primaryKey(),
  platform: text('platform').notNull(),                  // booking-com | agoda
  platformBookingId: text('platform_booking_id').notNull(),
  status: text('status').notNull(),                      // imported | cancelled | needs_review | error
  reservationId: uuid('reservation_id').references(() => reservations.id, { onDelete: 'set null' }),
  guestName: text('guest_name'),
  message: text('message').default(''),
  payload: jsonb('payload'),
  receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
}, (t) => ({
  platformBookingIdx: uniqueIndex('channel_bookings_platform_booking_idx').on(t.platform, t.platformBookingId),
}));

// A link the guest opens to pay an invoice online. The guest picks the gateway on the pay page, so one link
// serves local (Billplz) and foreign (Stripe) guests.
export const paymentLinks = pgTable('payment_links', {
  id: uuid('id').defaultRandom().primaryKey(),
  token: text('token').notNull().unique(),
  invoiceId: uuid('invoice_id').notNull().references(() => invoices.id, { onDelete: 'cascade' }),
  amount: doublePrecision('amount').notNull(),
  isDeposit: boolean('is_deposit').notNull().default(false),
  status: text('status').notNull().default('pending'), // pending | paid | cancelled
  provider: text('provider'),            // set once the guest has chosen a gateway
  providerRef: text('provider_ref'),
  providerUrl: text('provider_url'),
  sentTo: text('sent_to'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  remindedAt: timestamp('reminded_at', { withTimezone: true }), // when the guest was reminded the link is about to expire
  createdById: uuid('created_by_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
}, (t) => ({
  invoiceIdx: index('payment_links_invoice_idx').on(t.invoiceId),
  providerIdx: index('payment_links_provider_idx').on(t.provider, t.providerRef),
}));

// A pre-authorisation or incidental hold placed on a guest's card at the terminal. Nothing is charged until
// staff capture it (all or part) onto the invoice; releasing it just records that the hold was lifted.
export const cardHolds = pgTable('card_holds', {
  id: uuid('id').defaultRandom().primaryKey(),
  reservationId: uuid('reservation_id').notNull().references(() => reservations.id, { onDelete: 'cascade' }),
  amount: doublePrecision('amount').notNull(),
  status: text('status').notNull().default('held'), // held | released | captured
  capturedAmount: doublePrecision('captured_amount').default(0),
  cardBrand: text('card_brand'),
  cardLast4: text('card_last4'),
  approvalCode: text('approval_code'),
  walletType: text('wallet_type'),
  note: text('note').default(''),
  placedById: uuid('placed_by_id').references(() => users.id),
  resolvedById: uuid('resolved_by_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
}, (t) => ({
  reservationIdx: index('card_holds_reservation_idx').on(t.reservationId),
}));

export const folios = pgTable('folios', {
  id: uuid('id').defaultRandom().primaryKey(),
  reservationId: uuid('reservation_id').notNull().references(() => reservations.id),
  description: text('description').notNull(),
  amount: doublePrecision('amount').notNull(),
  category: text('category').default('Other'), // Room Service | Minibar | Laundry | Parking | Phone | Spa | Other
  windowId: uuid('window_id').references(() => folioWindows.id, { onDelete: 'set null' }), // null = the guest's window
  addedById: uuid('added_by_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
}, (t) => ({
  reservationIdx: index('folios_reservation_idx').on(t.reservationId),
}));

// ─── Operations ─────────────────────────────────────────────────────────────────

export const maintenanceTickets = pgTable('maintenance_tickets', {
  id: uuid('id').defaultRandom().primaryKey(),
  ticketNumber: text('ticket_number').unique(), // generated in maintenance.controller.js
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

// Every change to a stock quantity, so a shortfall can be traced to who moved what.
export const inventoryMovements = pgTable('inventory_movements', {
  id: uuid('id').defaultRandom().primaryKey(),
  inventoryId: uuid('inventory_id').notNull().references(() => inventory.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(), // received | used | adjusted | count
  quantity: doublePrecision('quantity').notNull(), // signed change
  balanceAfter: doublePrecision('balance_after').notNull(),
  reason: text('reason').default(''),
  userId: uuid('user_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
}, (t) => ({
  itemIdx: index('inventory_movements_item_idx').on(t.inventoryId, t.createdAt),
}));

// A physical count of shelf stock. Applying it moves the system quantities to match.
export const stockCounts = pgTable('stock_counts', {
  id: uuid('id').defaultRandom().primaryKey(),
  note: text('note').default(''),
  status: text('status').notNull().default('open'), // open | applied
  countedById: uuid('counted_by_id').references(() => users.id),
  appliedById: uuid('applied_by_id').references(() => users.id),
  appliedAt: timestamp('applied_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
});

export const stockCountLines = pgTable('stock_count_lines', {
  id: uuid('id').defaultRandom().primaryKey(),
  countId: uuid('count_id').notNull().references(() => stockCounts.id, { onDelete: 'cascade' }),
  inventoryId: uuid('inventory_id').notNull().references(() => inventory.id, { onDelete: 'cascade' }),
  expected: doublePrecision('expected').notNull(),
  counted: doublePrecision('counted').notNull(),
  unitPrice: doublePrecision('unit_price').notNull(),
}, (t) => ({
  countIdx: index('stock_count_lines_count_idx').on(t.countId),
}));

export const shifts = pgTable('shifts', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id),
  date: timestamp('date', { withTimezone: true }).notNull(),
  startTime: text('start_time').notNull(), // "HH:MM" string
  endTime: text('end_time').notNull(),
  department: text('department').default('Front Desk'),
  notes: text('notes').default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
}, (t) => ({
  dateIdx: index('shifts_date_idx').on(t.date),
}));

// ─── Logging / messaging ─────────────────────────────────────────────────────

// A staff change held until an administrator approves it. `action` keys the
// handler that is replayed on approval (see middleware/approval.middleware.js).
export const approvalRequests = pgTable('approval_requests', {
  id: uuid('id').defaultRandom().primaryKey(),
  requestedById: uuid('requested_by_id').notNull().references(() => users.id),
  action: text('action').notNull(),
  label: text('label').notNull(),
  summary: text('summary').notNull(),
  method: text('method').notNull(),
  path: text('path').notNull(),
  params: jsonb('params').notNull().default({}),
  query: jsonb('query').notNull().default({}),
  body: jsonb('body').notNull().default({}),
  status: text('status').notNull().default('pending'), // pending | approved | rejected | failed
  reviewedById: uuid('reviewed_by_id').references(() => users.id),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  reviewNote: text('review_note'),
  resultStatus: integer('result_status'),
  resultMessage: text('result_message'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
}, (t) => ({
  statusIdx: index('approval_requests_status_idx').on(t.status, t.createdAt),
  requesterIdx: index('approval_requests_requester_idx').on(t.requestedById),
}));

export const activityLogs = pgTable('activity_logs', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').references(() => users.id),
  action: text('action').notNull(),
  description: text('description').notNull(),
  entityType: text('entity_type'),
  entityId: text('entity_id'), // untyped polymorphic ref — no real FK
  method: text('method'),
  path: text('path'),
  statusCode: integer('status_code'),
  ip: text('ip'),
  approvalId: uuid('approval_id').references(() => approvalRequests.id),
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

// A named chat group (e.g. "Front Desk"). Its messages use the channel `grp_<id>`.
export const chatGroups = pgTable('chat_groups', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const chatGroupMembers = pgTable('chat_group_members', {
  groupId: uuid('group_id').notNull().references(() => chatGroups.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.groupId, t.userId] })]);

// How far each person has read each conversation; anything newer from someone else is unread.
export const chatReads = pgTable('chat_reads', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  channel: text('channel').notNull(),
  lastReadAt: timestamp('last_read_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.channel] })]);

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

// The wording of each guest email. A built-in email (booking_confirmation, payment_receipt, ...) has a row only once
// someone has edited or switched it off; deleting the row restores the default. Custom templates are rows of their own.
export const emailTemplates = pgTable('email_templates', {
  id: uuid('id').defaultRandom().primaryKey(),
  key: text('key').notNull().unique(),               // built-in event key, or custom-xxxxxxxx
  kind: text('kind').notNull().default('builtin'),   // builtin | custom
  name: text('name').notNull(),
  subject: text('subject').notNull(),
  body: text('body').notNull(),                      // plain text with {{placeholders}}
  enabled: boolean('enabled').notNull().default(true),
  updatedById: uuid('updated_by_id').references(() => users.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
});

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
  depositType: text('deposit_type').default('percent'),                 // percent | fixed
  depositPercent: doublePrecision('deposit_percent').default(0),       // share of the room total asked at booking
  depositFixed: doublePrecision('deposit_fixed').default(0),           // or a flat amount per booking
  sstRate: doublePrecision('sst_rate').default(0),                      // service tax (SST) %, charged on the room charge; 0 = not charged
  tourismTaxPerNight: doublePrecision('tourism_tax_per_night').default(0), // tourism tax per room per night for foreign guests; 0 = not charged
  taxId: text('tax_id').default(''),                                    // the business's tax identification number (TIN) for invoices and e-invoices
  eInvoiceClassification: text('e_invoice_classification').default(''), // default e-invoice classification code for invoice lines
  emailSenderName: text('email_sender_name').default(''),               // shown as the sender of guest emails, e.g. "Hotely Reservations"
  emailSenderAddress: text('email_sender_address').default(''),         // the business address guest emails come from; blank falls back to FROM_EMAIL
  depositRefundDays: integer('deposit_refund_days').default(7),         // full refund if cancelled this many days or more before arrival
  businessDate: date('business_date', { mode: 'string' }),             // the day the front desk is working on; moved on by the night audit. Null until first read.
});

// One row per closed business date: what the night audit saw and did, and the day's figures as they stood at close.
export const auditRuns = pgTable('audit_runs', {
  id: uuid('id').defaultRandom().primaryKey(),
  businessDate: date('business_date', { mode: 'string' }).notNull().unique(),
  mode: text('mode').notNull().default('auto'),                         // auto | manual
  runById: uuid('run_by_id').references(() => users.id),
  runAt: timestamp('run_at', { withTimezone: true }).defaultNow(),
  summary: jsonb('summary').notNull(),
});

// A company or travel agent the hotel bills later. Names and registration numbers are unique so one account is never split in two.
export const companies = pgTable('companies', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  type: text('type').notNull().default('company'),                      // company | travel_agent
  regNo: text('reg_no').notNull().default(''),
  billingContact: text('billing_contact').notNull().default(''),
  billingEmail: text('billing_email').notNull().default(''),
  billingAddress: text('billing_address').notNull().default(''),
  termsDays: integer('terms_days').notNull().default(30),
  creditLimit: doublePrecision('credit_limit'),                         // null = no limit; it only ever warns
  ratePlanId: uuid('rate_plan_id').references(() => ratePlans.id),
  commissionPct: doublePrecision('commission_pct').notNull().default(0),
  routingRules: jsonb('routing_rules').notNull().default({}),           // { room: 'company'|'guest', categories: { Minibar: 'company' } }
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
}, (t) => ({
  nameUnique: uniqueIndex('companies_name_unique').on(sql`lower(${t.name})`),
  regNoUnique: uniqueIndex('companies_reg_no_unique').on(t.regNo).where(sql`${t.regNo} <> ''`),
}));

// One bill of a stay. The guest's window is made with its invoice; a company window carries what the company pays.
// A window with no stay of its own (reservationId null) is a master window that collects charges from several stays.
export const folioWindows = pgTable('folio_windows', {
  id: uuid('id').defaultRandom().primaryKey(),
  reservationId: uuid('reservation_id').references(() => reservations.id, { onDelete: 'cascade' }),
  billTo: text('bill_to').notNull().default('guest'),                   // guest | company
  companyId: uuid('company_id').references(() => companies.id),
  label: text('label').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
}, (t) => ({
  oneGuestWindow: uniqueIndex('folio_windows_one_guest').on(t.reservationId).where(sql`${t.billTo} = 'guest'`),
  reservationIdx: index('folio_windows_reservation_idx').on(t.reservationId),
  oneMasterName: uniqueIndex('folio_windows_one_master').on(t.companyId, sql`lower(${t.label})`).where(sql`${t.reservationId} is null`),
  oneCompanyWindow: uniqueIndex('folio_windows_one_company').on(t.reservationId, t.companyId).where(sql`${t.billTo} = 'company'`),
}));
