// Which rate covers a night. Mirrors server/utils/ratePricing.js: the narrowest date range wins, then the later start, then the later row.
export const DAY_MS = 86_400_000;
export const ALL_DAYS = 127;

export const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (key: string, days: number) => dayKey(Date.parse(`${key}T00:00:00Z`) + days * DAY_MS);
export const weekdayOf = (key: string) => new Date(`${key}T00:00:00Z`).getUTCDay();
export const maskOf = (days: number[]) => days.reduce((m, d) => m | (1 << d), 0);
export const daysOf = (mask: number) => [0, 1, 2, 3, 4, 5, 6].filter((d) => mask & (1 << d));

/** Any row with `validFrom`, `validTo` (YYYY-MM-DD) and `dowMask`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the demo store holds untyped rows
export function pickRate<T extends Record<string, any>>(rates: T[], key: string): T | null {
  let best: T | null = null;
  let bestSpan = Infinity;
  for (const r of rates) {
    if (!(r.validFrom <= key && key <= r.validTo && (r.dowMask & (1 << weekdayOf(key))))) continue;
    const span = Date.parse(r.validTo) - Date.parse(r.validFrom);
    if (!best || span < bestSpan || (span === bestSpan && r.validFrom >= best.validFrom)) { best = r; bestSpan = span; }
  }
  return best;
}
