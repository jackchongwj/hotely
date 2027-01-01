import { and, asc, eq, gt, ne, sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { companies, folioWindows, invoices, reservations } from '../db/schema.js';
import { getBusinessDate } from './businessDate.service.js';
import { addPaymentIn, PaymentError } from './payments.service.js';

const db = getDb();
const cents = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** What the company has yet to pay: its company-window and master-folio invoices that are not void and still have a balance. Oldest first. */
const openInvoices = (companyId, q = db) => q.select({
  id: invoices.id, invoiceNumber: invoices.invoiceNumber, total: invoices.total, amountPaid: invoices.amountPaid, balance: invoices.balance,
  status: invoices.status, dueDate: invoices.dueDate, createdAt: invoices.createdAt,
  windowLabel: folioWindows.label, master: sql`${folioWindows.reservationId} is null`,
  reservationCode: reservations.reservationId,
}).from(invoices)
  .innerJoin(folioWindows, eq(invoices.windowId, folioWindows.id))
  .leftJoin(reservations, eq(invoices.reservationId, reservations.id))
  .where(and(eq(folioWindows.companyId, companyId), eq(folioWindows.billTo, 'company'), ne(invoices.status, 'void'), gt(invoices.balance, 0)))
  .orderBy(asc(invoices.createdAt), asc(invoices.id));

const DAY = 86_400_000;

/** A company's position: what it owes, how much of that is past its due date, and whether it has passed its credit limit (which only warns). */
export const accountOf = async (company) => {
  const today = new Date(`${await getBusinessDate()}T00:00:00Z`).getTime();
  const rows = await openInvoices(company.id);
  const invoicesOut = rows.map((i) => {
    const daysOverdue = i.dueDate ? Math.max(0, Math.floor((today - new Date(i.dueDate).getTime()) / DAY)) : 0;
    return { ...i, daysOverdue };
  });
  const owed = cents(invoicesOut.reduce((sum, i) => sum + i.balance, 0));
  const overdue = cents(invoicesOut.filter((i) => i.daysOverdue > 0).reduce((sum, i) => sum + i.balance, 0));
  return {
    companyId: company.id, name: company.name, owed, overdue,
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
