import { and, asc, eq, inArray } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { packages, ratePlanPackages, ratePlans, rates, reservations, roomDetails } from '../db/schema.js';
import { toClient } from '../utils/serialize.js';
import { ALL_DAYS, dowMask, quoteStay } from '../utils/ratePricing.js';
import { POSTINGS, packageLines } from '../utils/packages.js';
import { defaultPlan, packagesOfPlan } from '../services/ratePlans.service.js';

const db = getDb();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS = ['public', 'corporate', 'package', 'member'];
const bad = (status, message) => Object.assign(new Error(message), { status });
const fail = (res, error) => {
  if (error.status) return res.status(error.status).json({ message: error.message });
  console.error('[rates]', error);
  res.status(500).json({ message: 'Something went wrong with the rates.' });
};

const realDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const daysOf = (mask) => [0, 1, 2, 3, 4, 5, 6].filter((d) => mask & (1 << d));
const planOut = (plan) => toClient(plan);
const rateOut = (rate) => toClient({ ...rate, daysOfWeek: daysOf(rate.dowMask) });

const planOrThrow = async (id) => {
  if (!UUID.test(id ?? '')) throw bad(404, 'Rate plan not found');
  const [plan] = await db.select().from(ratePlans).where(eq(ratePlans.id, id));
  if (!plan) throw bad(404, 'Rate plan not found');
  return plan;
};

// ─── Plans ───────────────────────────────────────────────────────────────────

const cleanPlan = (body, base = {}) => {
  const code = String(body.code ?? base.code ?? '').trim().toUpperCase();
  const name = String(body.name ?? base.name ?? '').trim();
  const kind = body.kind ?? base.kind ?? 'public';
  const description = String(body.description ?? base.description ?? '').trim();
  const active = body.active ?? base.active ?? true;
  if (!/^[A-Z0-9][A-Z0-9-]{1,19}$/.test(code)) throw bad(400, 'The code is 2 to 20 letters, numbers or dashes, such as CORP-2026.');
  if (!name || name.length > 60) throw bad(400, 'Enter a name of up to 60 characters.');
  if (!KINDS.includes(kind)) throw bad(400, `The kind must be one of: ${KINDS.join(', ')}.`);
  if (description.length > 200) throw bad(400, 'The description can be up to 200 characters.');
  if (typeof active !== 'boolean') throw bad(400, 'Active must be true or false.');
  return { code, name, kind, description, active };
};

export const listPlans = async (_req, res) => {
  try {
    await defaultPlan();
    const links = await db.select().from(ratePlanPackages);
    const plans = await db.select().from(ratePlans).orderBy(asc(ratePlans.createdAt));
    res.json({ plans: plans.map((p) => ({ ...planOut(p), packageIds: links.filter((l) => l.ratePlanId === p.id).map((l) => l.packageId) })) });
  } catch (e) { fail(res, e); }
};

export const createPlan = async (req, res) => {
  try {
    const values = cleanPlan(req.body ?? {});
    const [clash] = await db.select({ id: ratePlans.id }).from(ratePlans).where(eq(ratePlans.code, values.code));
    if (clash) throw bad(409, `A rate plan with the code ${values.code} already exists.`);
    const [plan] = await db.insert(ratePlans).values(values).returning();
    res.status(201).json({ plan: planOut(plan) });
  } catch (e) { fail(res, e); }
};

export const updatePlan = async (req, res) => {
  try {
    const plan = await planOrThrow(req.params.id);
    const body = req.body ?? {};
    const values = cleanPlan(body, plan);
    if (plan.isDefault) {
      if (values.code !== plan.code) throw bad(400, 'The default plan keeps its code.');
      if (!values.active) throw bad(400, 'The default plan cannot be switched off.');
      values.kind = plan.kind;
    }
    if (values.code !== plan.code) {
      const [clash] = await db.select({ id: ratePlans.id }).from(ratePlans).where(eq(ratePlans.code, values.code));
      if (clash) throw bad(409, `A rate plan with the code ${values.code} already exists.`);
    }
    const [updated] = await db.update(ratePlans).set(values).where(eq(ratePlans.id, plan.id)).returning();
    res.json({ plan: planOut(updated) });
  } catch (e) { fail(res, e); }
};

export const deletePlan = async (req, res) => {
  try {
    const plan = await planOrThrow(req.params.id);
    if (plan.isDefault) throw bad(400, 'The default plan cannot be deleted.');
    const [inUse] = await db.select({ id: reservations.id }).from(reservations).where(eq(reservations.ratePlanId, plan.id)).limit(1);
    if (inUse) throw bad(409, `${plan.code} is in use by existing bookings, so it cannot be deleted. Switch it off instead and it stops being offered.`);
    await db.delete(ratePlans).where(eq(ratePlans.id, plan.id));
    res.json({ message: 'Rate plan deleted' });
  } catch (e) { fail(res, e); }
};

// ─── Rates ───────────────────────────────────────────────────────────────────

const number = (v) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
const optionalNight = (v, label) => {
  if (v == null || v === '') return null;
  const n = number(v);
  if (!Number.isInteger(n) || n < 1) throw bad(400, `${label} stay must be a whole number of nights, 1 or more.`);
  return n;
};

const cleanRate = async (body, base = {}) => {
  const roomTypeId = body.roomTypeId ?? base.roomTypeId;
  if (!UUID.test(roomTypeId ?? '')) throw bad(400, 'Choose a room type.');
  const [type] = await db.select({ id: roomDetails.id }).from(roomDetails).where(eq(roomDetails.id, roomTypeId));
  if (!type) throw bad(400, 'That room type does not exist.');

  const validFrom = body.validFrom ?? base.validFrom;
  const validTo = body.validTo ?? base.validTo;
  if (!realDate(validFrom) || !realDate(validTo)) throw bad(400, 'Enter real dates as YYYY-MM-DD.');
  if (validTo < validFrom) throw bad(400, 'The end date must not be before the start date.');

  const price = number(body.price ?? base.price);
  if (!Number.isFinite(price) || price < 0) throw bad(400, 'Enter the nightly price as a number, zero or more.');

  const extraRaw = body.extraAdult === undefined ? base.extraAdult : body.extraAdult;
  const extraAdult = extraRaw == null || extraRaw === '' ? null : number(extraRaw);
  if (extraAdult !== null && (!Number.isFinite(extraAdult) || extraAdult < 0)) throw bad(400, 'Enter the extra adult price as a number, zero or more.');

  let mask = base.dowMask ?? ALL_DAYS;
  if (body.daysOfWeek !== undefined) {
    const days = body.daysOfWeek;
    if (!Array.isArray(days) || days.length === 0 || !days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) throw bad(400, 'Choose at least one day of the week (0 is Sunday, 6 is Saturday).');
    mask = dowMask(days);
  }

  const minLos = optionalNight(body.minLos === undefined ? base.minLos : body.minLos, 'Minimum');
  const maxLos = optionalNight(body.maxLos === undefined ? base.maxLos : body.maxLos, 'Maximum');
  if (minLos && maxLos && maxLos < minLos) throw bad(400, 'The maximum stay cannot be shorter than the minimum stay.');

  const flags = {};
  for (const key of ['closed', 'closedToArrival', 'closedToDeparture']) {
    const v = body[key] ?? base[key] ?? false;
    if (typeof v !== 'boolean') throw bad(400, `${key} must be true or false.`);
    flags[key] = v;
  }
  return { roomTypeId, validFrom, validTo, dowMask: mask, price, extraAdult, minLos, maxLos, ...flags };
};

export const listRates = async (req, res) => {
  try {
    const plan = await planOrThrow(req.params.id);
    const { roomType } = req.query;
    const where = roomType ? and(eq(rates.ratePlanId, plan.id), eq(rates.roomTypeId, UUID.test(roomType) ? roomType : '00000000-0000-0000-0000-000000000000')) : eq(rates.ratePlanId, plan.id);
    res.json({ rates: (await db.select().from(rates).where(where).orderBy(asc(rates.validFrom), asc(rates.createdAt))).map(rateOut) });
  } catch (e) { fail(res, e); }
};

export const createRate = async (req, res) => {
  try {
    const plan = await planOrThrow(req.params.id);
    const values = await cleanRate(req.body ?? {});
    const [rate] = await db.insert(rates).values({ ...values, ratePlanId: plan.id }).returning();
    res.status(201).json({ rate: rateOut(rate) });
  } catch (e) { fail(res, e); }
};

const rateOrThrow = async (id) => {
  if (!UUID.test(id ?? '')) throw bad(404, 'Rate not found');
  const [rate] = await db.select().from(rates).where(eq(rates.id, id));
  if (!rate) throw bad(404, 'Rate not found');
  return rate;
};

export const updateRate = async (req, res) => {
  try {
    const rate = await rateOrThrow(req.params.id);
    const values = await cleanRate(req.body ?? {}, rate);
    const [updated] = await db.update(rates).set(values).where(eq(rates.id, rate.id)).returning();
    res.json({ rate: rateOut(updated) });
  } catch (e) { fail(res, e); }
};

export const deleteRate = async (req, res) => {
  try {
    const rate = await rateOrThrow(req.params.id);
    await db.delete(rates).where(eq(rates.id, rate.id));
    res.json({ message: 'Rate deleted' });
  } catch (e) { fail(res, e); }
};

// ─── Quote ───────────────────────────────────────────────────────────────────

/** What a stay would cost under a plan, and anything that stops it being sold. */
export const quote = async (req, res) => {
  try {
    const { roomType: roomTypeId, ratePlan: planId, arrival, departure } = req.query;
    const adults = req.query.adults === undefined ? 1 : Number(req.query.adults);
    if (!realDate(arrival) || !realDate(departure)) throw bad(400, 'Enter real arrival and departure dates as YYYY-MM-DD.');
    if (!Number.isInteger(adults) || adults < 1) throw bad(400, 'A stay needs at least one adult.');
    if (departure <= arrival) throw bad(400, 'Departure must be after arrival.');
    if (!UUID.test(roomTypeId ?? '')) throw bad(404, 'Room type not found');
    const [type] = await db.select().from(roomDetails).where(eq(roomDetails.id, roomTypeId));
    if (!type) throw bad(404, 'Room type not found');
    const plan = planId ? await planOrThrow(planId) : await defaultPlan();
    if (!plan.active) throw bad(409, 'This rate plan is not active.');

    const rows = await db.select().from(rates).where(and(eq(rates.ratePlanId, plan.id), eq(rates.roomTypeId, type.id)));
    const result = quoteStay({ rates: rows, rackRate: plan.isDefault ? (type.price ?? 0) : null, arrival, departure, adults });
    const lines = packageLines(await packagesOfPlan(plan.id), { nights: result.nights.length, adults });
    const packageTotal = Math.round(lines.reduce((sum, l) => sum + l.total, 0) * 100) / 100;
    res.json({ plan: { _id: plan.id, code: plan.code, name: plan.name }, roomType: { _id: type.id, name: type.name }, ...result, packages: lines, grandTotal: Math.round((result.total + packageTotal) * 100) / 100 });
  } catch (e) { fail(res, e); }
};

// ─── Packages ────────────────────────────────────────────────────────────────

const cleanPackage = (body, base = {}) => {
  const code = String(body.code ?? base.code ?? '').trim().toUpperCase();
  const name = String(body.name ?? base.name ?? '').trim();
  const price = number(body.price ?? base.price);
  const posting = body.posting ?? base.posting ?? 'per_night';
  const taxable = body.taxable ?? base.taxable ?? true;
  if (!/^[A-Z0-9][A-Z0-9-]{1,19}$/.test(code)) throw bad(400, 'The code is 2 to 20 letters, numbers or dashes, such as BKF.');
  if (!name || name.length > 60) throw bad(400, 'Enter a name of up to 60 characters.');
  if (!Number.isFinite(price) || price < 0) throw bad(400, 'Enter the price as a number, zero or more.');
  if (!POSTINGS.includes(posting)) throw bad(400, `Post it ${POSTINGS.join(', ')}.`);
  if (typeof taxable !== 'boolean') throw bad(400, 'Taxable must be true or false.');
  return { code, name, price, posting, taxable };
};

const packageOrThrow = async (id) => {
  if (!UUID.test(id ?? '')) throw bad(404, 'Package not found');
  const [pkg] = await db.select().from(packages).where(eq(packages.id, id));
  if (!pkg) throw bad(404, 'Package not found');
  return pkg;
};

export const listPackages = async (_req, res) => {
  try { res.json({ packages: (await db.select().from(packages).orderBy(asc(packages.createdAt), asc(packages.code))).map(toClient) }); } catch (e) { fail(res, e); }
};

export const createPackage = async (req, res) => {
  try {
    const values = cleanPackage(req.body ?? {});
    const [clash] = await db.select({ id: packages.id }).from(packages).where(eq(packages.code, values.code));
    if (clash) throw bad(409, `A package with the code ${values.code} already exists.`);
    const [pkg] = await db.insert(packages).values(values).returning();
    res.status(201).json({ package: toClient(pkg) });
  } catch (e) { fail(res, e); }
};

export const updatePackage = async (req, res) => {
  try {
    const pkg = await packageOrThrow(req.params.id);
    const values = cleanPackage(req.body ?? {}, pkg);
    if (values.code !== pkg.code) {
      const [clash] = await db.select({ id: packages.id }).from(packages).where(eq(packages.code, values.code));
      if (clash) throw bad(409, `A package with the code ${values.code} already exists.`);
    }
    const [updated] = await db.update(packages).set(values).where(eq(packages.id, pkg.id)).returning();
    res.json({ package: toClient(updated) });
  } catch (e) { fail(res, e); }
};

export const deletePackage = async (req, res) => {
  try {
    const pkg = await packageOrThrow(req.params.id);
    await db.delete(packages).where(eq(packages.id, pkg.id));
    res.json({ message: 'Package deleted' });
  } catch (e) { fail(res, e); }
};

/** Replaces the list of packages a plan offers. */
export const setPlanPackages = async (req, res) => {
  try {
    const plan = await planOrThrow(req.params.id);
    const ids = req.body?.packageIds;
    if (!Array.isArray(ids) || !ids.every((id) => UUID.test(id))) throw bad(400, 'Send the packages as a list of ids.');
    const unique = [...new Set(ids)];
    if (unique.length) {
      const found = await db.select({ id: packages.id }).from(packages).where(inArray(packages.id, unique));
      if (found.length !== unique.length) throw bad(400, 'One of those packages does not exist.');
    }
    await db.transaction(async (tx) => {
      await tx.delete(ratePlanPackages).where(eq(ratePlanPackages.ratePlanId, plan.id));
      if (unique.length) await tx.insert(ratePlanPackages).values(unique.map((packageId) => ({ ratePlanId: plan.id, packageId })));
    });
    res.json({ packageIds: unique });
  } catch (e) { fail(res, e); }
};
