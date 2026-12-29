// The demo's copy of the server's rate rules (server/utils/ratePricing.js and packages.js), kept small. Prices follow the same
// precedence: the narrowest range wins, then the later start, then the later row.
import type { Rec } from './store';

import { pickRate, dayKey, ALL_DAYS, maskOf, daysOf, DAY_MS as DAY } from '../lib/ratePricing';
export { dayKey, maskOf, daysOf, ALL_DAYS };

const cents = (n: number) => Math.round(n * 100) / 100;
const dayNumber = (key: string) => Date.parse(`${key}T00:00:00Z`) / DAY;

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
    _id: uid(), ratePlanId: plan._id, roomTypeId: type._id, validFrom: `${year - 1}-01-01`, validTo: `${year + 1}-12-31`, dowMask: ALL_DAYS,
    price, extraAdult: 30, minLos: null, maxLos: null, closed: false, closedToArrival: false, closedToDeparture: false,
  });
  const longStay = { _id: uid(), code: 'LONG', name: 'Long stay', description: '20% under standard for five nights or more', kind: 'public', active: true, isDefault: false };
  db.ratePlans = [bar, corp, bnb, longStay];
  db.packages = [breakfast, transfer];
  db.ratePlanPackages = [{ ratePlanId: bnb._id, packageId: breakfast._id }];
  // Seasons on the default plan, as the server seed: year-end peak +40%, June +20%, September and October -10%, Friday and Saturday +15%.
  const season = (t: Rec, validFrom: string, validTo: string, pct: number, dowMask = ALL_DAYS) =>
    ({ ...row(bar, t, Math.round(t.price * (1 + pct / 100))), validFrom, validTo, dowMask });
  const seasons = db.roomDetails.flatMap((t: Rec) => [
    season(t, `${year - 1}-01-01`, `${year + 1}-12-31`, 15, maskOf([5, 6])),
    ...[year - 1, year].map((y) => season(t, `${y}-12-20`, `${y + 1}-01-05`, 40)),
    ...[year, year + 1].flatMap((y) => [season(t, `${y}-06-01`, `${y}-06-30`, 20), season(t, `${y}-09-01`, `${y}-10-31`, -10)]),
  ]);
  db.rates = [
    ...seasons,
    ...db.roomDetails.map((t: Rec) => row(corp, t, Math.round(t.price * 0.85))),
    ...db.roomDetails.map((t: Rec) => row(bnb, t, t.price)),
    ...db.roomDetails.map((t: Rec) => ({ ...row(longStay, t, Math.round(t.price * 0.8)), minLos: 5 })),
  ];
}
