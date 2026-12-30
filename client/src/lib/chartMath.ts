/** Small, pure helpers the report charts share. Dates are 'YYYY-MM-DD' keys, read as UTC so a timezone never shifts a day. */

const utc = (key: string) => new Date(`${key}T00:00:00Z`);
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const shortDate = (key: string) => utc(key).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
export const longDate = (key: string) => utc(key).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const monthLabel = (key: string, withYear = true) =>
  utc(`${key.slice(0, 7)}-01`).toLocaleDateString('en-GB', { month: 'short', ...(withYear ? { year: '2-digit' } : {}), timeZone: 'UTC' });

/** 1,200 -> 1.2K, 15,000 -> 15K, 2,400,000 -> 2.4M. For axis ticks and labels on a mark. */
export const compact = (n: number) => {
  const abs = Math.abs(n);
  if (abs >= 1e6) return `${+(n / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${+(n / 1e3).toFixed(abs >= 1e4 ? 0 : 1)}K`;
  return String(Math.round(n));
};

/** Trailing average: each point is the mean of itself and the days before it, so the first points use what exists. */
export const movingAverage = (values: number[], window = 7) =>
  values.map((_, i) => {
    const slice = values.slice(Math.max(0, i - window + 1), i + 1);
    return +(slice.reduce((s, v) => s + v, 0) / slice.length).toFixed(2);
  });

export interface Extremes<T> { total: number; mean: number; best: { row: T; value: number } | null; worst: { row: T; value: number } | null }

export const extremes = <T,>(rows: T[], pick: (row: T) => number): Extremes<T> => {
  if (!rows.length) return { total: 0, mean: 0, best: null, worst: null };
  let best = { row: rows[0], value: pick(rows[0]) };
  let worst = best;
  let total = 0;
  for (const row of rows) {
    const value = pick(row);
    total += value;
    if (value > best.value) best = { row, value };
    if (value < worst.value) worst = { row, value };
  }
  return { total, mean: total / rows.length, best, worst };
};

/** Average of a value for each day of the week, Monday first. A weekday with no rows has n = 0. */
export const byWeekday = <T,>(rows: T[], dateOf: (row: T) => string, valueOf: (row: T) => number) => {
  const sums = WEEKDAYS.map(() => ({ sum: 0, n: 0 }));
  for (const row of rows) {
    const day = (utc(dateOf(row)).getUTCDay() + 6) % 7;
    sums[day].sum += valueOf(row);
    sums[day].n += 1;
  }
  return WEEKDAYS.map((day, i) => ({ day, mean: sums[i].n ? +(sums[i].sum / sums[i].n).toFixed(2) : 0, n: sums[i].n }));
};

/** Percentage change from one value to the next, or null when there is nothing to compare with. */
export const changePct = (from: number | undefined, to: number) => (from ? +(((to - from) / from) * 100).toFixed(1) : null);

/** An axis top and ticks that land on round numbers (1, 2, 2.5 or 5 times a power of ten), four steps from zero. */
export const niceAxis = (max: number) => {
  if (!(max > 0)) return { top: 4, ticks: [0, 1, 2, 3, 4] };
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * pow >= raw) ?? 10) * pow;
  return { top: step * 4, ticks: [0, 1, 2, 3, 4].map((i) => +(i * step).toFixed(6)) };
};
