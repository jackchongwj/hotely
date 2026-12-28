// How dates, money and payment methods are written in guest emails.

export const TIME_ZONE = () => process.env.HOTEL_TIMEZONE || 'Asia/Kuala_Lumpur';

export const when = (value, { time = true } = {}) => new Date(value).toLocaleString('en-MY', {
  timeZone: TIME_ZONE(), day: 'numeric', month: 'short', year: 'numeric',
  ...(time ? { hour: 'numeric', minute: '2-digit', hour12: true } : {}),
});

export const day = (value) => new Date(value).toLocaleDateString('en-MY', { timeZone: TIME_ZONE(), weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

export const moneyOf = (hotel) => (n) => `${hotel.currencySymbol ?? '$'}${Number(n).toFixed(2)}`;

const PROVIDERS = { billplz: 'Online banking / DuitNow (Billplz)', stripe: 'Card or wallet (Stripe)', sandbox: 'Test gateway' };

/** How the guest paid, in their words: "Visa ending 4421", "Apple Pay", "Online banking / DuitNow (Billplz)". */
export const howPaid = (p) => {
  switch (p.method) {
    case 'card': return p.cardBrand && p.cardLast4 ? `${p.cardBrand} ending ${p.cardLast4}` : 'Card';
    case 'wallet': return p.walletType || 'Mobile wallet';
    case 'online': return PROVIDERS[p.provider] ?? 'Online payment';
    case 'bank_transfer': return 'Bank transfer';
    case 'cash': return 'Cash';
    default: return 'Payment';
  }
};
