// Channels staff can record by hand at the desk. "online" payments only arrive through a gateway webhook.
export const DESK_CHANNELS = ['cash', 'card', 'wallet', 'bank_transfer', 'other'];

// Booking channels whose guests pay the platform, which then pays the hotel.
export const OTA_CHANNELS = ['Booking.com', 'Agoda'];

export const METHOD_LABELS = {
  ota: 'Prepaid via OTA',
  cash: 'Cash',
  card: 'Debit / Credit Card',
  wallet: 'Mobile Wallet',
  bank_transfer: 'Bank Transfer',
  online: 'Online Payment',
  other: 'Other',
};

export const methodLabel = (method) => METHOD_LABELS[method] ?? method;
