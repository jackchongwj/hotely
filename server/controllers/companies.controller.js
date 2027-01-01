import { z } from 'zod';
import { and, asc, count, eq, ilike, or, sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { companies, ratePlans, reservations } from '../db/schema.js';
import { toClient } from '../utils/serialize.js';
import { sortClause } from '../utils/sorting.js';
import { logActivity } from '../services/activityLog.service.js';
import { normalizeRules, ROUTABLE_CATEGORIES } from '../services/routingRules.service.js';
import { accountOf, agingReport, payCompany, statementOf } from '../services/cityLedger.service.js';
import { buildStatementPdf } from '../services/statementPdf.js';
import { sendStatementEmail } from '../services/email.service.js';
import { getHotel } from '../emails/hotel.js';
import { parseDeskPayment, PaymentError } from '../services/payments.service.js';

const db = getDb();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (status, message) => Object.assign(new Error(message), { status });
const fail = (res, error) => {
  if (error.status) return res.status(error.status).json({ message: error.message });
  console.error('[companies]', error);
  res.status(500).json({ message: 'Something went wrong with the companies.' });
};

const text = (max) => z.string().trim().max(max);
const fields = {
  name: text(150).min(1, 'Name is required'),
  type: z.enum(['company', 'travel_agent']),
  regNo: text(40),
  billingContact: text(120),
  billingEmail: z.union([z.literal(''), z.string().trim().email('Billing email is not valid')]),
  billingAddress: text(300),
  termsDays: z.number().int().min(0).max(365),
  creditLimit: z.number().min(0).nullable(),
  ratePlanId: z.string().regex(UUID, 'Rate plan is not valid').nullable(),
  commissionPct: z.number().min(0).max(100),
  active: z.boolean(),
  routingRules: z.object({
    room: z.enum(['company', 'guest']),
    categories: z.object(Object.fromEntries(ROUTABLE_CATEGORIES.map((k) => [k, z.enum(['company', 'guest']).optional()]))).strict(),
  }).strict(),
};
const createSchema = z.object(fields).partial().required({ name: true });
const updateSchema = z.object(fields).partial();

const parse = (schema, body) => {
  const result = schema.safeParse(body ?? {});
  if (!result.success) throw bad(400, result.error.issues.map((e) => `${e.path.join('.') || 'body'}: ${e.message}`).join('; '));
  return result.data;
};

const stays = sql`(select count(*) from ${reservations} where ${reservations.companyId} = ${companies.id})::int`;
// What the company still owes on its company invoices, and the part of it past its due date (the hotel's business day).
const openOf = (extra) => sql`(select coalesce(sum(i.balance), 0) from invoices i join folio_windows w on w.id = i.window_id
  where w.company_id = ${companies.id} and w.bill_to = 'company' and i.status <> 'void' and i.balance > 0 ${extra})::float8`;
const owed = openOf(sql``);
const overdue = openOf(sql`and i.due_date < (select coalesce(business_date, current_date) from hotel_settings limit 1)`);
const SHAPE = {
  id: companies.id, name: companies.name, type: companies.type, regNo: companies.regNo, billingContact: companies.billingContact,
  billingEmail: companies.billingEmail, billingAddress: companies.billingAddress, termsDays: companies.termsDays,
  creditLimit: companies.creditLimit, ratePlanId: companies.ratePlanId, commissionPct: companies.commissionPct, routingRules: companies.routingRules, active: companies.active,
  ratePlan: { id: ratePlans.id, code: ratePlans.code, name: ratePlans.name },
  reservationCount: stays, owed, overdue,
};
const select = () => db.select(SHAPE).from(companies).leftJoin(ratePlans, eq(companies.ratePlanId, ratePlans.id));
const out = (row) => toClient({ ...row, ratePlan: row.ratePlan?.id ? row.ratePlan : null, routingRules: normalizeRules(row.routingRules) });

const oneOrThrow = async (id) => {
  if (!UUID.test(id ?? '')) throw bad(404, 'Company not found');
  const [row] = await select().where(eq(companies.id, id));
  if (!row) throw bad(404, 'Company not found');
  return row;
};

const checkPlan = async (ratePlanId) => {
  if (!ratePlanId) return;
  const [plan] = await db.select({ id: ratePlans.id }).from(ratePlans).where(eq(ratePlans.id, ratePlanId));
  if (!plan) throw bad(400, 'Rate plan not found');
};

// Names compare ignoring case and edge spaces, the way the unique index does; registration numbers compare as typed.
const refuseDuplicate = async ({ name, regNo }, exceptId) => {
  const clashes = [];
  if (name) clashes.push(sql`lower(${companies.name}) = lower(${name})`);
  if (regNo) clashes.push(eq(companies.regNo, regNo));
  if (!clashes.length) return;
  const found = await db.select({ id: companies.id, name: companies.name, regNo: companies.regNo }).from(companies).where(or(...clashes));
  const other = found.find((c) => c.id !== exceptId);
  if (other) throw bad(409, name && other.name.toLowerCase() === name.toLowerCase() ? `A company named "${other.name}" already exists` : `Registration number ${regNo} already belongs to "${other.name}"`);
};

const COMPANY_SORT = { name: companies.name, type: companies.type, terms: companies.termsDays, status: companies.active, stays };

export const listCompanies = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(500, Math.max(1, parseInt(req.query.limit) || 20));
    const search = req.query.search?.trim();
    const conditions = [];
    if (search) conditions.push(or(ilike(companies.name, `%${search}%`), ilike(companies.regNo, `%${search}%`), ilike(companies.billingContact, `%${search}%`)));
    if (['company', 'travel_agent'].includes(req.query.type)) conditions.push(eq(companies.type, req.query.type));
    if (req.query.active === 'true' || req.query.active === 'false') conditions.push(eq(companies.active, req.query.active === 'true'));
    const where = conditions.length ? and(...conditions) : undefined;

    const [rows, [{ total }]] = await Promise.all([
      select().where(where).orderBy(...sortClause(req.query, COMPANY_SORT, 'name', companies.id)).offset((page - 1) * limit).limit(limit),
      db.select({ total: count() }).from(companies).where(where),
    ]);
    res.json({ companies: rows.map(out), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
  } catch (error) { fail(res, error); }
};

export const createCompany = async (req, res) => {
  try {
    const data = parse(createSchema, req.body);
    await refuseDuplicate(data);
    await checkPlan(data.ratePlanId);
    const [row] = await db.insert(companies).values(data).returning({ id: companies.id });
    logActivity(req, 'company_created', `Company "${data.name}" created`, 'company', row.id);
    res.status(201).json({ message: 'Company created', company: out(await oneOrThrow(row.id)) });
  } catch (error) { fail(res, error); }
};

export const updateCompany = async (req, res) => {
  try {
    const current = await oneOrThrow(req.params.id);
    const data = parse(updateSchema, req.body);
    await refuseDuplicate(data, current.id);
    await checkPlan(data.ratePlanId);
    if (Object.keys(data).length) await db.update(companies).set(data).where(eq(companies.id, current.id));
    logActivity(req, 'company_updated', `Company "${data.name ?? current.name}" updated`, 'company', current.id);
    res.json({ message: 'Company updated', company: out(await oneOrThrow(current.id)) });
  } catch (error) { fail(res, error); }
};

export const getCompanyAccount = async (req, res) => {
  try {
    const current = await oneOrThrow(req.params.id);
    res.json(toClient(await accountOf(current)));
  } catch (error) { fail(res, error); }
};

export const getArAging = async (req, res) => {
  try { res.json(toClient(await agingReport())); } catch (error) { fail(res, error); }
};

export const getCompanyStatement = async (req, res) => {
  try {
    const current = await oneOrThrow(req.params.id);
    res.json(toClient(await statementOf(current)));
  } catch (error) { fail(res, error); }
};

export const getCompanyStatementPdf = async (req, res) => {
  try {
    const current = await oneOrThrow(req.params.id);
    const pdf = await buildStatementPdf({ hotel: await getHotel(), company: current, statement: await statementOf(current) });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Statement-${current.name.replace(/[^\w]+/g, '-')}.pdf"`);
    res.send(pdf);
  } catch (error) { fail(res, error); }
};

export const sendCompanyStatement = async (req, res) => {
  try {
    const current = await oneOrThrow(req.params.id);
    if (!current.billingEmail) throw bad(400, `${current.name} has no billing email. Add one on the Companies page.`);
    const statement = await statementOf(current);
    if (statement.account.owed <= 0) throw bad(400, `${current.name} owes nothing, so there is no statement to send.`);
    const pdf = await buildStatementPdf({ hotel: await getHotel(), company: current, statement });
    try { await sendStatementEmail(current, statement, pdf); } catch (err) { return res.status(500).json({ message: err.message }); }
    logActivity(req, 'company_statement_sent', `Statement sent to "${current.name}"`, 'company', current.id);
    res.json({ message: `Statement sent to ${current.billingEmail}` });
  } catch (error) { fail(res, error); }
};

/** One bank transfer from the company, spread over its open invoices oldest first. */
export const recordCompanyPayment = async (req, res) => {
  try {
    const current = await oneOrThrow(req.params.id);
    const entry = parseDeskPayment({ ...req.body, method: 'bank_transfer' });
    const allocations = await payCompany(current.id, entry, { recordedById: req.user?.id });
    logActivity(req, 'company_payment', `Payment of ${entry.amount.toFixed(2)} from "${current.name}" recorded against ${allocations.length} invoice${allocations.length === 1 ? '' : 's'}`, 'company', current.id);
    res.json({ allocations: toClient(allocations), account: toClient(await accountOf(current)) });
  } catch (error) {
    if (error instanceof PaymentError) return res.status(error.status).json({ message: error.message });
    fail(res, error);
  }
};

export const deleteCompany = async (req, res) => {
  try {
    const current = await oneOrThrow(req.params.id);
    if (current.reservationCount > 0) throw bad(409, `${current.name} has ${current.reservationCount} stay${current.reservationCount === 1 ? '' : 's'} on record. Switch it off instead of deleting it.`);
    await db.delete(companies).where(eq(companies.id, current.id));
    logActivity(req, 'company_deleted', `Company "${current.name}" deleted`, 'company', current.id);
    res.json({ message: 'Company deleted' });
  } catch (error) { fail(res, error); }
};

/** For booking: the company, or a thrown 404 / 400 when it is unknown or switched off. */
export const companyForBooking = async (id) => {
  const company = await oneOrThrow(id);
  if (!company.active) throw bad(400, `${company.name} is switched off and cannot take new bookings`);
  return company;
};
