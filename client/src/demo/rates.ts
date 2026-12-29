// The demo's copy of the server's rate rules (server/utils/ratePricing.js and packages.js), kept small. Prices follow the same
// precedence: the narrowest range wins, then the later start, then the later row.
import type { Rec } from './store';

const DAY = 86_400_000;
const cents = (n: number) => Math.round(n * 100) / 100;
const dow = (key: string) => new Date(`${key}T00:00:00Z`).getUTCDay();
const dayNumber = (key: string) => Date.parse(`${key}T00:00:00Z`) / DAY;
export const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const ALL_DAYS = 127;
export const maskOf = (days: number[]) => days.reduce((m, d) => m | (1 << d), 0);
export const daysOf = (mask: number) => [0, 1, 2, 3, 4, 5, 6].filter((d) => mask & (1 << d));

export function pickRate(rates: Rec[], key: string): Rec | null {
  let best: Rec | null = null;
  let bestSpan = Infinity;
  for (const r of rates) {
    if (!(r.validFrom <= key && key <= r.validTo && (r.dowMask & (1 << dow(key))))) continue;
    const span = dayNumber(r.validTo) - dayNumber(r.validFrom);
    if (!best || span < bestSpan || (span === bestSpan && r.validFrom >= best.validFrom)) { best = r; bestSpan = span; }
  }
  return best;
}

export interface Violation { code: string; date: string; message: string }

export function quoteStay(rates: Rec[], rackRate: number | null, arrival: string, departure: string, adults: number) {
  const from = arrival.slice(0, 10), to = departure.slice(0, 10);
  const count = Math.round((dayNumber(to) - dayNumber(from)));
  const violations: Violation[] = [];
  const nights = Array.from({ length: count }, (_, i) => {
    const stayDate = dayKey(Date.parse(`${from}T00:00:00Z`) + i * DAY);
    const found = pickRate(rates, stayDate);
    if (!found) {
      if (rackRate == null) { violations.push({ code: 'no_rate', date: stayDate, message: `No rate is set for ${stayDate}.` }); return { stayDate, rate: 0, base: 0, extra: 0, source: 'none' }; }
      return { stayDate, rate: cents(rackRate), base: cents(rackRate), extra: 0, source: 'rack' };
    }
    if (found.closed) violations.push({ code: 'closed', date: stayDate, message: `${stayDate} is closed for sale.` });
    const extra = cents(Math.max(0, adults - 2) * (found.extraAdult ?? 0));
    return { stayDate, rate: cents(found.price + extra), base: cents(found.price), extra, source: 'rate' };
  });
  const onArrival = pickRate(rates, from), onDeparture = pickRate(rates, to);
  const plural = (n: number) => `${n} night${n === 1 ? '' : 's'}`;
  if (onArrival?.closedToArrival) violations.push({ code: 'closed_to_arrival', date: from, message: `Arrivals are closed on ${from}.` });
  if (onDeparture?.closedToDeparture) violations.push({ code: 'closed_to_departure', date: to, message: `Departures are closed on ${to}.` });
  if (onArrival?.minLos && nights.length < onArrival.minLos) violations.push({ code: 'min_los', date: from, message: `This rate needs a stay of at least ${plural(onArrival.minLos)}.` });
  if (onArrival?.maxLos && nights.length > onArrival.maxLos) violations.push({ code: 'max_los', date: from, message: `This rate allows a stay of at most ${plural(onArrival.maxLos)}.` });
  return { nights, total: cents(nights.reduce((s, n) => s + n.rate, 0)), violations };
}

export function packageLines(packages: Rec[], nights: number, adults: number) {
  return packages.filter((p) => p.price > 0).map((p) => {
    const quantity = p.posting === 'per_stay' ? 1 : p.posting === 'per_night' ? nights : nights * adults;
    return { packageId: p._id, code: p.code, description: p.name, quantity, unitPrice: p.price, total: cents(p.price * quantity), taxable: !!p.taxable };
  });
}

/** What the demo hotel sells: the default plan on standard prices, a corporate plan 15% under them, and bed and breakfast. */
export function seedRates(db: Rec, uid: () => string) {
  const [bar, corp, bnb] = [
    { _id: uid(), code: 'BAR', name: 'Best Available Rate', description: "The standard price. With no rates set it is each room type's standard price.", kind: 'public', active: true, isDefault: true },
    { _id: uid(), code: 'CORP', name: 'Corporate rate', description: 'For companies with a signed agreement', kind: 'corporate', active: true, isDefault: false },
    { _id: uid(), code: 'BNB', name: 'Bed and breakfast', description: 'Room with breakfast for every guest', kind: 'package', active: true, isDefault: false },
  ];
  const breakfast = { _id: uid(), code: 'BKF', name: 'Breakfast', price: 25, posting: 'per_person', taxable: true };
  const transfer = { _id: uid(), code: 'AIRPORT', name: 'Airport transfer', price: 80, posting: 'per_stay', taxable: false };
  const year = new Date().getUTCFullYear();
  const row = (plan: Rec, type: Rec, price: number) => ({
    _id: uid(), ratePlanId: plan._id, roomTypeId: type._id, validFrom: `${year}-01-01`, validTo: `${year + 1}-12-31`, dowMask: ALL_DAYS,
    price, extraAdult: 30, minLos: null, maxLos: null, closed: false, closedToArrival: false, closedToDeparture: false,
  });
  db.ratePlans = [bar, corp, bnb];
  db.packages = [breakfast, transfer];
  db.ratePlanPackages = [{ ratePlanId: bnb._id, packageId: breakfast._id }];
  db.rates = [
    ...db.roomDetails.map((t: Rec) => row(corp, t, Math.round(t.price * 0.85))),
    ...db.roomDetails.map((t: Rec) => row(bnb, t, t.price)),
  ];
}
