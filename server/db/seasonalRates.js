import { and, eq } from 'drizzle-orm';
import { ratePlans, rates, roomDetails } from './schema.js';

const FRI_SAT = (1 << 5) | (1 << 6);
const EVERY_DAY = 127;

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
    const rows = [];
    for (const t of types) {
      const price = (pct) => Math.round(t.price * (1 + pct / 100));
      const add = (validFrom, validTo, pct, dowMask = EVERY_DAY) => rows.push({ ratePlanId: bar.id, roomTypeId: t.id, validFrom, validTo, dowMask, price: price(pct), extraAdult: 30 });
      add(`${year - 1}-01-01`, `${year + 1}-12-31`, 15, FRI_SAT);
      for (const y of [year - 1, year]) add(`${y}-12-20`, `${y + 1}-01-05`, 40);
      for (const y of [year, year + 1]) { add(`${y}-06-01`, `${y}-06-30`, 20); add(`${y}-09-01`, `${y}-10-31`, -10); }
    }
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
