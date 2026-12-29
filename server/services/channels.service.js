import crypto from 'node:crypto';
import { desc, eq, and, sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { channelBookings, guests, reservations, roomDetails } from '../db/schema.js';
import { nextCustomerId } from '../db/sequences.js';
import { PLATFORMS, getPlatform, isConnected, missingSettings, propertyIdOf, sharedSecret } from '../channels/platforms.js';
import { bookRoom } from '../controllers/reservation.controller.js';
import { ensureInvoice } from '../controllers/invoice.controller.js';
import { recordOtaPrepaid } from './ota.service.js';
import { settleDepositOnCancel } from './deposits.service.js';
import { notifyAll } from './notification.service.js';
import { publicApiUrl } from './paymentLinks.service.js';

const db = getDb();

export class ChannelError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const DAY = 24 * 60 * 60 * 1000;
const text = (value) => (typeof value === 'string' ? value.trim() : '');
const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') && !Number.isNaN(Date.parse(value));

/** Checks a request really comes from the platform: its property, then the shared secret. Nothing else is trusted. */
export const authorise = (platformId, secret, propertyId) => {
  const platform = getPlatform(platformId);
  if (!platform) throw new ChannelError(404, 'Unknown booking platform.');
  if (!isConnected(platform)) throw new ChannelError(503, `${platform.name} is not connected yet. Set ${missingSettings(platform).join(' and ')} on the server.`);

  const given = Buffer.from(text(secret));
  const wanted = Buffer.from(sharedSecret());
  if (given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) throw new ChannelError(401, 'Invalid channel secret.');
  if (text(String(propertyId ?? '')) !== propertyIdOf(platform)) throw new ChannelError(403, `This is not the ${platform.name} property connected to this hotel.`);
  return platform;
};

const parse = (raw = {}) => {
  const bookingId = text(String(raw.bookingId ?? ''));
  if (!bookingId) throw new ChannelError(400, 'bookingId is required.');
  const status = ['new', 'cancelled', 'modified'].includes(raw.status) ? raw.status : 'new';
  const guest = raw.guest ?? {};
  const booking = {
    bookingId, status,
    guest: { firstName: text(guest.firstName), lastName: text(guest.lastName), email: text(guest.email).toLowerCase(), phone: text(guest.phone), nationality: text(guest.nationality), address: text(guest.address) },
    roomType: text(raw.roomType), arrival: text(raw.arrival), departure: text(raw.departure),
    adults: Math.max(Number(raw.adults) || 1, 1), children: Math.max(Number(raw.children) || 0, 0),
    total: Math.round(Number(raw.total) * 100) / 100 || 0, prepaid: raw.prepaid === true,
  };
  if (status === 'new') {
    if (!booking.guest.firstName || !booking.guest.lastName || !booking.guest.email) throw new ChannelError(400, 'guest needs a firstName, lastName and email.');
    if (!booking.roomType) throw new ChannelError(400, 'roomType is required.');
    if (!isDate(booking.arrival)) throw new ChannelError(400, 'arrival must be a date like 2026-12-31.');
    if (!isDate(booking.departure)) throw new ChannelError(400, 'departure must be a date like 2026-12-31.');
    if (Date.parse(booking.departure) <= Date.parse(booking.arrival)) throw new ChannelError(400, 'departure must be after arrival.');
  }
  return booking;
};

const record = async (platform, booking, fields) => {
  const values = { platform: platform.id, platformBookingId: booking.bookingId, guestName: `${booking.guest.firstName} ${booking.guest.lastName}`.trim() || null, ...fields };
  await db.insert(channelBookings).values({ ...values, payload: booking })
    .onConflictDoUpdate({ target: [channelBookings.platform, channelBookings.platformBookingId], set: { ...fields, payload: booking, updatedAt: new Date() } });
};

const alert = (title, message) => notifyAll('new_booking', title, message, '/settings/hotel').catch(() => undefined);

const findOrCreateGuest = async (booking) => {
  const [found] = await db.select().from(guests).where(and(sql`lower(${guests.email}) = ${booking.guest.email}`, eq(guests.isDeleted, false)));
  if (found) return found;
  // The platform does not send ID details; these are placeholders to be completed at check-in.
  const [guest] = await db.insert(guests).values({
    customerId: await nextCustomerId(), firstName: booking.guest.firstName, lastName: booking.guest.lastName,
    email: booking.guest.email, phone: booking.guest.phone || 'Not provided',
    identification: 'To collect at check-in', dateOfBirth: new Date('1900-01-01'),
    nationality: booking.guest.nationality || 'Not provided', address: booking.guest.address || 'Not provided',
    notes: 'Created from a booking platform. Collect ID details at check-in.',
  }).returning();
  return guest;
};

const importNew = async (platform, booking) => {
  const fail = async (message) => {
    await record(platform, booking, { status: 'error', message });
    await alert(`${platform.name} booking needs attention`, `${booking.bookingId} for ${booking.guest.firstName} ${booking.guest.lastName}: ${message}`);
    return { status: 'error', message };
  };

  const [roomType] = await db.select().from(roomDetails).where(sql`lower(${roomDetails.name}) = ${booking.roomType.toLowerCase()}`);
  if (!roomType) return fail(`Room type "${booking.roomType}" is not set up in this hotel. Add it or rename one to match, then have ${platform.name} resend the booking.`);

  const guest = await findOrCreateGuest(booking);
  const nights = Math.round((Date.parse(booking.departure) - Date.parse(booking.arrival)) / DAY);
  let reservation;
  try {
    reservation = await bookRoom(guest, roomType, {
      numAdults: booking.adults, numChildren: booking.children, daysOfStay: nights,
      arrivalDate: booking.arrival, departureDate: booking.departure, bookingChannel: platform.name,
    }, { override: true });
  } catch (error) {
    if (error.status) return fail(`${error.message}. The hotel still has to honour this booking, so make room or contact ${platform.name}.`);
    throw error;
  }

  let message = '';
  const { invoice } = await ensureInvoice(reservation.id);
  if (booking.prepaid && booking.total > 0) {
    await recordOtaPrepaid(invoice.id, { amount: booking.total, reference: booking.bookingId });
    if (Math.abs(booking.total - invoice.total) > 0.005) {
      message = `${platform.name} collected ${booking.total.toFixed(2)} but this stay's invoice is ${invoice.total.toFixed(2)}. Check the rate.`;
    }
  }
  await record(platform, booking, { status: 'imported', reservationId: reservation.id, message });
  notifyAll('new_booking', `New ${platform.name} booking`, `${reservation.reservationId} for ${guest.firstName} ${guest.lastName} (${booking.arrival} to ${booking.departure})`, '/booking/reservations').catch(() => undefined);
  return { status: 'imported', reservationId: reservation.id };
};

const importCancellation = async (platform, booking, existing) => {
  if (!existing?.reservationId) {
    await record(platform, booking, { status: 'cancelled', message: `Cancelled on ${platform.name} before it reached this system.` });
    return { status: 'cancelled' };
  }
  const [reservation] = await db.update(reservations).set({ cancelled: true }).where(eq(reservations.id, existing.reservationId)).returning();
  await settleDepositOnCancel(existing.reservationId).catch((error) => console.error('Deposit settlement failed:', error));
  await record(platform, booking, { status: 'cancelled', reservationId: existing.reservationId, message: `Cancelled on ${platform.name}. Any amount ${platform.name} collected is refunded by them.` });
  notifyAll('cancelled', `${platform.name} cancellation`, `Reservation ${reservation.reservationId} (${existing.guestName ?? 'guest'}) was cancelled on ${platform.name}`, '/booking/reservations').catch(() => undefined);
  return { status: 'cancelled', reservationId: existing.reservationId };
};

/** Takes one booking event from a platform and brings the hotel's records in line. Safe to deliver twice. */
export const importBooking = async (platformId, raw) => {
  const platform = getPlatform(platformId);
  const booking = parse(raw);
  const [existing] = await db.select().from(channelBookings).where(and(eq(channelBookings.platform, platform.id), eq(channelBookings.platformBookingId, booking.bookingId)));

  if (booking.status === 'cancelled') return importCancellation(platform, booking, existing);

  if (booking.status === 'modified' && existing?.reservationId) {
    const message = `Changed on ${platform.name}${booking.arrival ? ` (now ${booking.arrival} to ${booking.departure})` : ''}. Review the reservation and update it by hand.`;
    await record(platform, booking, { status: 'needs_review', reservationId: existing.reservationId, message });
    await alert(`${platform.name} booking changed`, `${booking.bookingId} for ${existing.guestName ?? 'a guest'}: ${message}`);
    return { status: 'needs_review', reservationId: existing.reservationId };
  }

  if (existing && existing.status !== 'error') return { status: 'duplicate', reservationId: existing.reservationId };
  return importNew(platform, parse({ ...raw, status: 'new' }));
};

/** What the settings page shows: each platform's state and what has come in lately. */
export const channelOverview = async () => {
  const recentRows = await db.select({
    id: channelBookings.id, platform: channelBookings.platform, platformBookingId: channelBookings.platformBookingId,
    status: channelBookings.status, message: channelBookings.message, guestName: channelBookings.guestName,
    receivedAt: channelBookings.updatedAt, reservationCode: reservations.reservationId,
  }).from(channelBookings).leftJoin(reservations, eq(channelBookings.reservationId, reservations.id))
    .orderBy(desc(channelBookings.updatedAt)).limit(25);

  const counts = await db.select({ platform: channelBookings.platform, status: channelBookings.status, n: sql`count(*)::int` })
    .from(channelBookings).groupBy(channelBookings.platform, channelBookings.status);

  const platforms = PLATFORMS.map((p) => {
    const mine = counts.filter((c) => c.platform === p.id);
    const count = (status) => mine.find((c) => c.status === status)?.n ?? 0;
    return {
      id: p.id, name: p.name, propertyLabel: p.propertyLabel, envNames: [p.propertyEnv, 'CHANNEL_WEBHOOK_SECRET'],
      connected: isConnected(p), missing: missingSettings(p),
      bookingsUrl: `${publicApiUrl()}/api/channels/${p.id}/bookings`,
      imported: count('imported'), needsAttention: count('error') + count('needs_review'),
      lastReceivedAt: recentRows.find((r) => r.platform === p.id)?.receivedAt ?? null,
    };
  });
  const names = Object.fromEntries(PLATFORMS.map((p) => [p.id, p.name]));
  return { platforms, recent: recentRows.map((r) => ({ ...r, platformName: names[r.platform] ?? r.platform })) };
};
