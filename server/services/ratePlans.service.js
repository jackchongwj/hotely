import { and, eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { packages, ratePlanPackages, ratePlans, rates } from '../db/schema.js';
import { quoteStay } from '../utils/ratePricing.js';

const db = getDb();

export const DEFAULT_PLAN = { code: 'BAR', name: 'Best Available Rate', description: 'The standard price. With no rates set it is each room type\'s rack price.', kind: 'public', isDefault: true };

/** The plan used when a booking names none. It always exists: it is created the first time it is needed. */
export const defaultPlan = async () => {
  const [found] = await db.select().from(ratePlans).where(eq(ratePlans.isDefault, true));
  if (found) return found;
  const [created] = await db.insert(ratePlans).values(DEFAULT_PLAN).onConflictDoNothing().returning();
  if (created) return created;
  const [again] = await db.select().from(ratePlans).where(eq(ratePlans.isDefault, true));
  return again;
};

/** The packages a plan offers. */
export const packagesOfPlan = async (ratePlanId, q = db) => {
  if (!ratePlanId) return [];
  const rows = await q.select({ pkg: packages }).from(ratePlanPackages).innerJoin(packages, eq(ratePlanPackages.packageId, packages.id)).where(eq(ratePlanPackages.ratePlanId, ratePlanId));
  return rows.map((r) => r.pkg).sort((a, b) => a.createdAt - b.createdAt || a.code.localeCompare(b.code));
};

/** The plan's packages as plain rows to keep on a reservation, so a later price change or new package does not reach it. */
export const packageSnapshot = async (ratePlanId, q = db) =>
  (await packagesOfPlan(ratePlanId, q)).map((p) => ({ id: p.id, code: p.code, name: p.name, price: p.price, posting: p.posting, taxable: p.taxable }));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const httpError = (status, message, extra = {}) => Object.assign(new Error(message), { status }, extra);

/** The plan a booking names, or the default plan. Refuses an unknown or switched-off plan. */
export const planForBooking = async (ratePlanId, q = db, { allowInactive = false } = {}) => {
  if (!ratePlanId) return defaultPlan();
  if (!UUID.test(ratePlanId)) throw httpError(404, 'Rate plan not found');
  const [plan] = await q.select().from(ratePlans).where(eq(ratePlans.id, ratePlanId));
  if (!plan) throw httpError(404, 'Rate plan not found');
  if (!plan.active && !allowInactive) throw httpError(409, `The rate plan ${plan.code} is switched off.`);
  return plan;
};

/**
 * Prices a stay under a plan. Throws a 409 carrying `violations` when the plan does not allow it. `ignore` drops violations that do not
 * apply (a change that leaves a night alone should not be blocked by a restriction added after that night was sold), and `override`
 * lets an administrator, or an import from a platform, sell it anyway: a night with no rate then takes the room type's rack price.
 * Returns `{ plan, quote, nights }` where `nights` maps each date to the rate and plan to store.
 */
export const priceStay = async ({ roomType, ratePlanId, arrival, departure, adults, ignore = () => false, override = false, allowInactive = false }, q = db) => {
  const plan = await planForBooking(ratePlanId, q, { allowInactive });
  const rows = await q.select().from(rates).where(and(eq(rates.ratePlanId, plan.id), eq(rates.roomTypeId, roomType.id)));
  const quote = quoteStay({ rates: rows, rackRate: plan.isDefault || override ? (roomType.price ?? 0) : null, arrival, departure, adults });
  const blocking = quote.violations.filter((v) => !ignore(v));
  if (blocking.length && !override) {
    throw httpError(409, blocking.map((v) => v.message).join(' '), { violations: blocking });
  }
  const nights = new Map(quote.nights.map((n) => [n.stayDate, { rate: n.rate, ratePlanId: plan.id }]));
  return { plan, quote, nights };
};
