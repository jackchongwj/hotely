// The booking platforms the hotel can connect. A platform is connected when the hotel's property id on it and
// the shared secret the platform (or its channel manager) signs requests with are both set.
export const PLATFORMS = [
  { id: 'booking-com', name: 'Booking.com', propertyEnv: 'BOOKINGCOM_HOTEL_ID', propertyLabel: 'Hotel ID' },
  { id: 'agoda', name: 'Agoda', propertyEnv: 'AGODA_PROPERTY_ID', propertyLabel: 'Property ID' },
];

export const SECRET_ENV = 'CHANNEL_WEBHOOK_SECRET';

export const getPlatform = (id) => PLATFORMS.find((p) => p.id === id) ?? null;

export const propertyIdOf = (platform) => process.env[platform.propertyEnv] ?? '';
export const sharedSecret = () => process.env[SECRET_ENV] ?? '';

/** Environment variables still to set before this platform can send bookings. */
export const missingSettings = (platform) =>
  [platform.propertyEnv, SECRET_ENV].filter((name) => !process.env[name]);

export const isConnected = (platform) => missingSettings(platform).length === 0;
