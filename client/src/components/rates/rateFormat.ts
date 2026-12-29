import type { PackagePosting, Rate, RatePlanKind } from '../../services/api';

export const KIND_LABELS: Record<RatePlanKind, string> = { public: 'Public', corporate: 'Corporate', package: 'Package', member: 'Member' };

export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export const POSTING_LABELS: Record<PackagePosting, string> = {
  per_night: 'per room, per night',
  per_person: 'per adult, per night',
  per_stay: 'once per stay',
};

const dateText = (key: string) => new Date(`${key}T00:00:00Z`).toLocaleDateString('en-MY', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });

export const dateRange = (from: string, to: string) => (from === to ? dateText(from) : `${dateText(from)} to ${dateText(to)}`);

export const daysText = (days: number[]) => {
  if (days.length === 7) return 'Every day';
  const weekdays = [1, 2, 3, 4, 5], weekend = [0, 6];
  const same = (a: number[], b: number[]) => a.length === b.length && b.every((d) => a.includes(d));
  if (same(days, weekdays)) return 'Mon to Fri';
  if (same(days, weekend)) return 'Sat and Sun';
  return [1, 2, 3, 4, 5, 6, 0].filter((d) => days.includes(d)).map((d) => DAY_NAMES[d]).join(', ');
};

export const stayText = (rate: Pick<Rate, 'minLos' | 'maxLos'>) => {
  const { minLos, maxLos } = rate;
  if (minLos && maxLos) return `${minLos} to ${maxLos} nights`;
  if (minLos) return `${minLos}+ nights`;
  if (maxLos) return `Up to ${maxLos} nights`;
  return 'Any length';
};

export const restrictionsOf = (rate: Pick<Rate, 'closed' | 'closedToArrival' | 'closedToDeparture'>) => [
  rate.closed && 'Closed',
  rate.closedToArrival && 'No arrivals',
  rate.closedToDeparture && 'No departures',
].filter(Boolean) as string[];

/** Rates that share dates, days and restrictions are one season; they differ only by the room type's price. */
export const seasonKey = (r: Rate) =>
  [r.validFrom, r.validTo, [...r.daysOfWeek].sort().join(''), r.extraAdult, r.minLos, r.maxLos, r.closed, r.closedToArrival, r.closedToDeparture].join('|');

export const groupSeasons = (rates: Rate[]): Rate[][] => {
  const groups = new Map<string, Rate[]>();
  for (const r of rates) groups.set(seasonKey(r), [...(groups.get(seasonKey(r)) ?? []), r]);
  return [...groups.values()].sort((a, b) => a[0].validFrom.localeCompare(b[0].validFrom) || a[0].validTo.localeCompare(b[0].validTo));
};
