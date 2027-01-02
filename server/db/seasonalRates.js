import { and, eq } from 'drizzle-orm';
import { ratePlans, rates, roomDetails } from './schema.js';

const FRI_SAT = (1 << 5) | (1 << 6);
const EVERY_DAY = 127;

const SEASON_EXTRA_ADULT = 30;

/** The rows for one room type, laid out around `year`: weekend uplift from the year before to the year after, and the seasons around them. */
export const seasonRows = (t, ratePlanId, year) => {
  const rows = [];
  const add = (validFrom, validTo, pct, dowMask = EVERY_DAY) => rows.push({
    ratePlanId, roomTypeId: t.id, validFrom, validTo, dowMask, price: Math.round(t.price * (1 + pct / 100)), extraAdult: SEASON_EXTRA_ADULT,
  });
  add(`${year - 1}-01-01`, `${year + 1}-12-31`, 15, FRI_SAT);
  for (const y of [year - 1, year]) add(`${y}-12-20`, `${y + 1}-01-05`, 40);
  for (const y of [year, year + 1]) { add(`${y}-06-01`, `${y}-06-30`, 20); add(`${y}-09-01`, `${y}-10-31`, -10); }
  return rows;
};

/**
 * Seasonal prices on the Best Available Rate plan, and a long-stay plan. Safe to run again: it adds nothing to a plan that already has rates.
 * Seasons repeat every year: year-end peak (20 Dec to 5 Jan, +40%), school holidays (June, +20%), low season (September and October, -10%),
 * and Friday and Saturday nights +15% all year. Where they overlap the shortest range wins, so peak beats the weekend uplift.
 * The long-stay plan is 20% under standard but needs five nights.
 */
export const ensureSeasonalRates = async (db, today = new Date()) => {
  const [bar] = await db.select().from(ratePlans).where(eq(ratePlans.isDefault, true));
  if (!bar) return { added: 0 };
  const types = await db.select().from(roomDetails);
  const year = today.getUTCFullYear();
  const added = [];

  const existing = await db.select({ id: rates.id }).from(rates).where(eq(rates.ratePlanId, bar.id)).limit(1);
  if (!existing.length) {
    const rows = types.flatMap((t) => seasonRows(t, bar.id, year));
    await db.insert(rates).values(rows);
    added.push(`${rows.length} seasonal rates on ${bar.code}`);
  }

  let [long] = await db.select().from(ratePlans).where(eq(ratePlans.code, 'LONG'));
  if (!long) {
    [long] = await db.insert(ratePlans).values({ code: 'LONG', name: 'Long stay', description: '20% under standard for five nights or more', kind: 'public' }).returning();
    await db.insert(rates).values(types.map((t) => ({
      ratePlanId: long.id, roomTypeId: t.id, validFrom: `${year - 1}-01-01`, validTo: `${year + 1}-12-31`, dowMask: EVERY_DAY,
      price: Math.round(t.price * 0.8), extraAdult: 30, minLos: 5,
    })));
    added.push('the LONG plan');
  }
  return { added: added.length, what: added };
};

/**
 * Lays the seasons out for the years still to come, so they never run out under the hotel. A plan is covered up to the year its last
 * rate ends; this adds each later year up to two years after today's (the last year of a layout has no year-end peak of its own,
 * so the year after next is the one left short). It adds only whole years and never touches a rate already there, so it is safe to run
 * on every check.
 */
export const extendSeasonalRates = async (db, { today = new Date(), ratePlanId } = {}) => {
  if (!ratePlanId) {
    const [bar] = await db.select().from(ratePlans).where(eq(ratePlans.isDefault, true));
    if (!bar) return { added: 0 };
    ratePlanId = bar.id;
  }
  const target = today.getUTCFullYear() + 2;
  const rows = [];
  for (const t of await db.select().from(roomDetails)) {
    const mine = await db.select({ validTo: rates.validTo }).from(rates).where(and(eq(rates.ratePlanId, ratePlanId), eq(rates.roomTypeId, t.id)));
    if (!mine.length) continue;
    const covered = Math.max(...mine.map((r) => Number(String(r.validTo).slice(0, 4))));
    const add = (validFrom, validTo, pct, dowMask = EVERY_DAY) => rows.push({
      ratePlanId, roomTypeId: t.id, validFrom, validTo, dowMask, price: Math.round(t.price * (1 + pct / 100)), extraAdult: SEASON_EXTRA_ADULT,
    });
    for (let y = covered + 1; y <= target; y++) {
      add(`${y}-01-01`, `${y}-12-31`, 15, FRI_SAT);
      add(`${y - 1}-12-20`, `${y}-01-05`, 40);
      add(`${y}-06-01`, `${y}-06-30`, 20);
      add(`${y}-09-01`, `${y}-10-31`, -10);
    }
  }
  if (rows.length) await db.insert(rates).values(rows);
  return { added: rows.length };
};
