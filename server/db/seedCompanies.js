import { eq } from 'drizzle-orm';
import { companies, folioWindows, invoices, reservations } from './schema.js';
import { companyWindowOf } from '../services/routingRules.service.js';
import { ensureOwedInvoice } from '../controllers/invoice.controller.js';
import { addPayment } from '../services/payments.service.js';

// The companies in the sample data. They match the ones in the client's demo mode.
export const COMPANY_SEED = [
  {
    name: 'Axiata Group', type: 'company', regNo: '199201012345', billingContact: 'Daniel Teo', billingEmail: 'daniel@axiata.example',
    billingAddress: 'Menara Axiata, Kuala Lumpur', termsDays: 45, creditLimit: 15000, corporate: true,
    routingRules: { room: 'company', categories: { 'Room Service': 'company', Minibar: 'company' } },
  },
  {
    name: 'Petronas Dagangan Berhad', type: 'company', regNo: '198201008750', billingContact: 'Nurul Huda', billingEmail: 'nurul@petronas-dagangan.example',
    billingAddress: 'Tower 1, Kuala Lumpur', termsDays: 30, creditLimit: 20000, corporate: true,
    routingRules: { room: 'company', categories: {} },
  },
  {
    name: 'Sunrise Travel & Tours', type: 'travel_agent', regNo: '201101005512', billingContact: 'Farah Aziz', billingEmail: 'farah@sunrise-travel.example',
    billingAddress: 'Jalan Ampang, Kuala Lumpur', termsDays: 30, creditLimit: null, commissionPct: 10, routingRules: { room: 'guest', categories: {} },
  },
  {
    name: 'Old Mill Trading', type: 'company', regNo: '', billingContact: 'Gopal Rao', billingEmail: '', billingAddress: '',
    termsDays: 14, creditLimit: 3000, active: false, routingRules: { room: 'guest', categories: {} },
  },
];

/** Adds the sample companies. `prefix` goes in front of the name and registration number (tests use it to keep theirs apart). */
export const seedCompanies = async (db, { corporatePlanId = null, prefix = '', only = COMPANY_SEED.length } = {}) =>
  db.insert(companies).values(COMPANY_SEED.slice(0, only).map(({ corporate, ...c }) => ({
    ...c, name: `${prefix}${c.name}`, regNo: c.regNo ? `${prefix}${c.regNo}` : '', ratePlanId: corporate ? corporatePlanId : null,
  }))).returning();

/**
 * Bills stays to companies the way the app does: the stay is booked to the company, its room goes to the company's
 * window (or to a named group folio, made once per company and name), and the company invoice is made from that.
 * `paid` records a bank transfer against the stay's own company invoice.
 * @param assignments [{ reservationId, companyId, group?, paid? }]
 */
export const billStaysToCompanies = async (db, assignments) => {
  const masters = new Map();
  const windowIds = new Set();
  const paidOn = [];
  for (const { reservationId, companyId, group, paid } of assignments) {
    const [company] = await db.select().from(companies).where(eq(companies.id, companyId));
    let window;
    if (group) {
      const key = `${companyId}:${group}`;
      if (!masters.has(key)) masters.set(key, (await db.insert(folioWindows).values({ reservationId: null, billTo: 'company', companyId, label: group }).returning())[0]);
      window = masters.get(key);
    } else {
      window = await companyWindowOf(db, reservationId, company);
    }
    await db.update(reservations).set({ companyId, roomWindowId: window.id }).where(eq(reservations.id, reservationId));
    windowIds.add(window.id);
    if (paid) paidOn.push({ windowId: window.id, amount: paid });
  }
  for (const id of windowIds) await ensureOwedInvoice(id);
  for (const { windowId, amount } of paidOn) {
    const [invoice] = await db.select().from(invoices).where(eq(invoices.windowId, windowId));
    await addPayment(invoice.id, { method: 'bank_transfer', amount, reference: 'SEED-TRANSFER', isDeposit: false });
  }
  const made = [];
  for (const id of windowIds) made.push(...await db.select().from(invoices).where(eq(invoices.windowId, id)));
  return { invoices: made };
};
