import { and, eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { companies, folioWindows } from '../db/schema.js';

const db = getDb();

/** The folio categories a company can route one by one. Matches the choices on the folio screen. */
export const ROUTABLE_CATEGORIES = ['Room Service', 'Minibar', 'Laundry', 'Parking', 'Phone', 'Spa', 'Other'];

/** A stored rule, with anything missing filled in as "guest pays". */
export const normalizeRules = (raw) => ({
  room: raw?.room === 'company' ? 'company' : 'guest',
  categories: Object.fromEntries(Object.entries(raw?.categories ?? {}).filter(([k, v]) => ROUTABLE_CATEGORIES.includes(k) && (v === 'company' || v === 'guest'))),
});

/** The company window of a stay, made the first time it is needed. Safe to call twice at once. */
export const companyWindowOf = async (q, reservationId, company) => {
  await q.insert(folioWindows).values({ reservationId, billTo: 'company', companyId: company.id, label: company.name }).onConflictDoNothing();
  const [window] = await q.select().from(folioWindows)
    .where(and(eq(folioWindows.reservationId, reservationId), eq(folioWindows.billTo, 'company'), eq(folioWindows.companyId, company.id)));
  return window;
};

/** The company whose rule applies to this stay: the one it is booked to, if it is still switched on. */
const ruleOwner = async (q, reservation) => {
  if (!reservation.companyId) return null;
  const [company] = await q.select().from(companies).where(eq(companies.id, reservation.companyId));
  return company?.active ? company : null;
};

/** Where a new charge of this category should be billed: the company's window id, or null for the guest's. */
export const windowForCharge = async (reservation, category, q = db) => {
  const company = await ruleOwner(q, reservation);
  if (!company || normalizeRules(company.routingRules).categories[category] !== 'company') return null;
  return (await companyWindowOf(q, reservation.id, company)).id;
};

/** At check-in: the company's window id if its rule sends the room there, otherwise null (the guest keeps it). */
export const windowForRoom = async (reservation, q = db) => {
  const company = await ruleOwner(q, reservation);
  if (!company || normalizeRules(company.routingRules).room !== 'company') return null;
  return (await companyWindowOf(q, reservation.id, company)).id;
};
