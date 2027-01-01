import { and, asc, desc, eq, gt, gte, inArray, ne, sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { companies, folioWindows, invoicePayments, invoices, reservations } from '../db/schema.js';
import { getBusinessDate } from './businessDate.service.js';
import { addPaymentIn, PaymentError } from './payments.service.js';

const db = getDb();
const cents = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** What a company has yet to pay: its company-window and master-folio invoices that are not void and still have a balance. Oldest first. `companyId` null means every company's. */
const openInvoices = (companyId, q = db) => q.select({
  companyId: folioWindows.companyId, id: invoices.id, invoiceNumber: invoices.invoiceNumber, total: invoices.total, amountPaid: invoices.amountPaid, balance: invoices.balance,
  status: invoices.status, dueDate: invoices.dueDate, createdAt: invoices.createdAt,
  windowLabel: folioWindows.label, master: sql`${folioWindows.reservationId} is null`,
  reservationCode: reservations.reservationId,
}).from(invoices)
  .innerJoin(folioWindows, eq(invoices.windowId, folioWindows.id))
  .leftJoin(reservations, eq(invoices.reservationId, reservations.id))
  .where(and(companyId ? eq(folioWindows.companyId, companyId) : undefined, eq(folioWindows.billTo, 'company'), ne(invoices.status, 'void'), gt(invoices.balance, 0)))
  .orderBy(asc(invoices.createdAt), asc(invoices.id));

const DAY = 86_400_000;

/** Days past due: none yet is "current". Buckets are 1 to 30, 31 to 60, 61 to 90 and over 90 days late. */
export const BUCKETS = ['current', 'd30', 'd60', 'd90', 'over90'];
const bucketOf = (daysOverdue) => daysOverdue <= 0 ? 'current' : daysOverdue <= 30 ? 'd30' : daysOverdue <= 60 ? 'd60' : daysOverdue <= 90 ? 'd90' : 'over90';
const emptyAging = () => Object.fromEntries(BUCKETS.map((b) => [b, 0]));
const withAge = (rows, today) => rows.map((i) => ({ ...i, daysOverdue: i.dueDate ? Math.max(0, Math.floor((today - new Date(i.dueDate).getTime()) / DAY)) : 0 }));
const agingOf = (rows) => {
  const aging = emptyAging();
  for (const i of rows) aging[bucketOf(i.daysOverdue)] = cents(aging[bucketOf(i.daysOverdue)] + i.balance);
  return aging;
};
const businessDay = async () => new Date(`${await getBusinessDate()}T00:00:00Z`).getTime();

/** A company's position: what it owes, how much of that is past its due date, and whether it has passed its credit limit (which only warns). */
export const accountOf = async (company) => {
  const invoicesOut = withAge(await openInvoices(company.id), await businessDay());
  const owed = cents(invoicesOut.reduce((sum, i) => sum + i.balance, 0));
  const overdue = cents(invoicesOut.filter((i) => i.daysOverdue > 0).reduce((sum, i) => sum + i.balance, 0));
  return {
    companyId: company.id, name: company.name, owed, overdue, aging: agingOf(invoicesOut),
    creditLimit: company.creditLimit ?? null, overLimit: company.creditLimit != null && owed > company.creditLimit,
    termsDays: company.termsDays, invoices: invoicesOut,
  };
};

/**
 * One payment from a company, spread over its open invoices oldest first. All or nothing: if anything cannot be
 * recorded, none of it is. More than the company owes is refused, so no money is left unassigned.
 */
export const payCompany = async (companyId, entry, { recordedById = null } = {}) => {
  const [company] = await db.select().from(companies).where(eq(companies.id, companyId));
  if (!company) throw new PaymentError(404, 'Company not found');
  return db.transaction(async (tx) => {
    const open = await openInvoices(companyId, tx);
    const owed = cents(open.reduce((sum, i) => sum + i.balance, 0));
    if (entry.amount > owed) throw new PaymentError(400, `${company.name} owes ${owed.toFixed(2)}, which is less than the ${entry.amount.toFixed(2)} paid. Record no more than is owed.`);
    let left = entry.amount;
    const allocations = [];
    for (const invoice of open) {
      if (left <= 0) break;
      const share = cents(Math.min(left, invoice.balance));
      const { payment } = await addPaymentIn(tx, invoice.id, { ...entry, amount: share }, { recordedById });
      allocations.push({ invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber, paymentId: payment.id, amount: payment.amount });
      left = cents(left - payment.amount);
    }
    if (left > 0) throw new PaymentError(409, 'The company\'s invoices changed while the payment was being recorded. Try again.');
    return allocations;
  });
};

/** Every company that owes something, largest debt first, with how old it is, and the totals for the hotel. */
export const agingReport = async () => {
  const today = await businessDay();
  const rows = withAge(await openInvoices(null), today);
  const byCompany = new Map();
  for (const row of rows) byCompany.set(row.companyId, [...(byCompany.get(row.companyId) ?? []), row]);
  const list = byCompany.size ? await db.select().from(companies).where(inArray(companies.id, [...byCompany.keys()])) : [];
  const out = list.map((company) => {
    const mine = byCompany.get(company.id);
    const owed = cents(mine.reduce((sum, i) => sum + i.balance, 0));
    return {
      companyId: company.id, name: company.name, type: company.type, owed, aging: agingOf(mine), termsDays: company.termsDays,
      creditLimit: company.creditLimit ?? null, overLimit: company.creditLimit != null && owed > company.creditLimit,
    };
  }).sort((a, b) => b.owed - a.owed || a.name.localeCompare(b.name));
  const aging = emptyAging();
  for (const c of out) for (const b of BUCKETS) aging[b] = cents(aging[b] + c.aging[b]);
  return { asOf: new Date(today).toISOString().slice(0, 10), companies: out, totals: { owed: cents(out.reduce((sum, c) => sum + c.owed, 0)), aging } };
};

const STATEMENT_DAYS = 60;

/** What goes on a company's statement: its account as of the business day and the payments it made in the last 60 days. */
export const statementOf = async (company) => {
  const account = await accountOf(company);
  const since = new Date(Date.now() - STATEMENT_DAYS * DAY);
  const payments = await db.select({
    paidAt: invoicePayments.paidAt, amount: invoicePayments.amount, reference: invoicePayments.reference, invoiceNumber: invoices.invoiceNumber,
  }).from(invoicePayments)
    .innerJoin(invoices, eq(invoicePayments.invoiceId, invoices.id))
    .innerJoin(folioWindows, eq(invoices.windowId, folioWindows.id))
    .where(and(eq(folioWindows.companyId, company.id), eq(folioWindows.billTo, 'company'), eq(invoicePayments.kind, 'payment'), eq(invoicePayments.status, 'succeeded'), gte(invoicePayments.paidAt, since)))
    .orderBy(desc(invoicePayments.paidAt));
  return { asOf: await getBusinessDate(), account, payments, paymentDays: STATEMENT_DAYS };
};
