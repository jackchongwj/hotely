import { dateKey, nightDates } from './stayNights.js';

export const ALL_DAYS = 127;
/** Adults included in a rate. Each adult beyond this pays the rate's extra adult price per night. */
export const BASE_OCCUPANCY = 2;

const DAY = 86_400_000;
const cents = (n) => Math.round(n * 100) / 100;
const dayNumber = (key) => Date.parse(`${key}T00:00:00Z`) / DAY;

/** A weekday mask from day numbers, Sunday = 0 ... Saturday = 6. */
export const dowMask = (days) => days.reduce((mask, d) => {
  if (!Number.isInteger(d) || d < 0 || d > 6) throw new Error(`Day ${d} is not a weekday number from 0 (Sunday) to 6 (Saturday).`);
  return mask | (1 << d);
}, 0);

const covers = (rate, key) =>
  rate.validFrom <= key && key <= rate.validTo && (rate.dowMask & (1 << new Date(`${key}T00:00:00Z`).getUTCDay())) !== 0;

/**
 * The rate that applies to a night. When several overlap the most specific wins: the narrowest date range,
 * then the one starting later, then the one entered last.
 */
export const pickRate = (rates, key) => {
  let best = null;
  let bestSpan = Infinity;
  for (const rate of rates) {
    if (!covers(rate, key)) continue;
    const span = dayNumber(rate.validTo) - dayNumber(rate.validFrom);
    if (!best || span < bestSpan || (span === bestSpan && rate.validFrom >= best.validFrom)) { best = rate; bestSpan = span; }
  }
  return best;
};

const plural = (n) => `${n} night${n === 1 ? '' : 's'}`;

/**
 * What a stay costs under one rate plan for one room type, night by night, and why it cannot be sold if it cannot.
 * `rates` are that plan's rows for that room type. A night no rate covers falls back to `rackRate` when there is one
 * (the default plan); otherwise it is not for sale. Restrictions from the arrival night's rate (minimum and maximum stay,
 * closed to arrival), the departure day's rate (closed to departure) and each night's rate (closed) are all reported.
 */
export const quoteStay = ({ rates, rackRate = null, arrival, departure, adults = 1 }) => {
  if (!(adults >= 1)) throw new Error('A stay needs at least one adult.');
  const from = dateKey(arrival);
  const to = dateKey(departure);
  if (to <= from) throw new Error('Departure must be after arrival.');

  const violations = [];
  const nights = nightDates(from, to).map((stayDate) => {
    const found = pickRate(rates, stayDate);
    if (!found) {
      if (rackRate == null) { violations.push({ code: 'no_rate', date: stayDate, message: `No rate is set for ${stayDate}.` }); return { stayDate, rate: 0, base: 0, extra: 0, source: 'none', rateId: null }; }
      return { stayDate, rate: cents(rackRate), base: cents(rackRate), extra: 0, source: 'rack', rateId: null };
    }
    if (found.closed) violations.push({ code: 'closed', date: stayDate, message: `${stayDate} is closed for sale.` });
    const extra = cents(Math.max(0, adults - BASE_OCCUPANCY) * (found.extraAdult ?? 0));
    return { stayDate, rate: cents(found.price + extra), base: cents(found.price), extra, source: 'rate', rateId: found.id ?? null };
  });

  const onArrival = pickRate(rates, from);
  const onDeparture = pickRate(rates, to);
  if (onArrival?.closedToArrival) violations.push({ code: 'closed_to_arrival', date: from, message: `Arrivals are closed on ${from}.` });
  if (onDeparture?.closedToDeparture) violations.push({ code: 'closed_to_departure', date: to, message: `Departures are closed on ${to}.` });
  if (onArrival?.minLos && nights.length < onArrival.minLos) violations.push({ code: 'min_los', date: from, message: `This rate needs a stay of at least ${plural(onArrival.minLos)}.` });
  if (onArrival?.maxLos && nights.length > onArrival.maxLos) violations.push({ code: 'max_los', date: from, message: `This rate allows a stay of at most ${plural(onArrival.maxLos)}.` });

  return { nights, total: cents(nights.reduce((sum, n) => sum + n.rate, 0)), violations };
};
