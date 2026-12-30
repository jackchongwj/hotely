import { and, asc, eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { companies, folios, folioWindows, invoiceLineItems, invoicePayments, invoices, reservations } from '../db/schema.js';
import { toClient } from '../utils/serialize.js';
import { guestWindow, invoiceOfWindow, roomBlockIn } from '../services/folioWindows.service.js';
import { invoiceFigures, lockStay, writeInvoiceFigures } from './invoice.controller.js';
import { PaymentError, settleInvoiceIn } from '../services/payments.service.js';

const db = getDb();
const cents = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const fail = (res, error) => {
  if (error instanceof PaymentError) return res.status(error.status).json({ message: error.message });
  return res.status(400).json({ message: error.message });
};

/** Every window of a stay with what it carries and its invoice, if it has one. The guest's window always comes first. */
const describeWindows = async (reservationId, q = db) => {
  await guestWindow(reservationId, q);
  const [reservation] = await q.select().from(reservations).where(eq(reservations.id, reservationId));
  const rows = await q.select({ window: folioWindows, companyName: companies.name }).from(folioWindows)
    .leftJoin(companies, eq(folioWindows.companyId, companies.id))
    .where(eq(folioWindows.reservationId, reservationId)).orderBy(asc(folioWindows.billTo), asc(folioWindows.createdAt));
  const sorted = [...rows].sort((a, b) => (a.window.billTo === 'guest' ? -1 : 0) - (b.window.billTo === 'guest' ? -1 : 0));
  return Promise.all(sorted.map(async ({ window, companyName }) => {
    const invoice = await invoiceOfWindow(window, q);
    return {
      id: window.id,
      reservationId,
      billTo: window.billTo,
      label: window.label,
      company: window.companyId ? { id: window.companyId, name: companyName } : null,
      roomBlock: roomBlockIn(reservation, window),
      invoice: invoice ? { id: invoice.id, invoiceNumber: invoice.invoiceNumber, total: invoice.total, balance: invoice.balance, amountPaid: invoice.amountPaid, status: invoice.status } : null,
    };
  }));
};

/**
 * Changes how a stay's charges are routed, then brings every invoice of the stay in line with it, all or nothing.
 * A change that would leave an invoice worth less than what has been paid on it is refused, and so is one touching a voided invoice.
 */
const rerouteStay = async (reservationId, mutate) => db.transaction(async (tx) => {
  await lockStay(tx, reservationId);
  await mutate(tx);
  const windows = await tx.select().from(folioWindows).where(eq(folioWindows.reservationId, reservationId));
  for (const window of windows) {
    const invoice = await invoiceOfWindow(window, tx);
    if (!invoice || invoice.status === 'void') continue;
    const figures = await invoiceFigures(reservationId, window, tx);
    if (cents(figures.taxes.total) < cents(invoice.amountPaid)) {
      throw new PaymentError(409, `${invoice.invoiceNumber} has already been paid ${cents(invoice.amountPaid).toFixed(2)}, which is more than it would be worth after this change. Refund the payment first.`);
    }
    await writeInvoiceFigures(tx, invoice.id, figures);
    await settleInvoiceIn(tx, invoice.id);
  }
});

const windowOfStay = async (q, reservationId, windowId) => {
  if (!UUID.test(String(windowId ?? ''))) throw new PaymentError(400, 'Choose a window.');
  const [window] = await q.select().from(folioWindows).where(and(eq(folioWindows.id, windowId), eq(folioWindows.reservationId, reservationId)));
  if (!window) throw new PaymentError(400, 'That window does not belong to this stay.');
  return window;
};

const assertOpen = async (q, window) => {
  const invoice = await invoiceOfWindow(window, q);
  if (invoice?.status === 'void') throw new PaymentError(409, `${invoice.invoiceNumber} is void, so nothing can be moved to or from it.`);
};

/** The window id to store: the guest's window is stored as null, the same as "never routed". */
const stored = (window) => (window.billTo === 'guest' ? null : window.id);

export const listWindows = async (req, res) => {
  try {
    const { reservationId } = req.query;
    if (!UUID.test(String(reservationId ?? ''))) return res.status(400).json({ message: 'reservationId is required' });
    const [reservation] = await db.select({ id: reservations.id }).from(reservations).where(eq(reservations.id, reservationId));
    if (!reservation) return res.status(404).json({ message: 'Reservation not found' });
    res.json({ windows: toClient(await describeWindows(reservationId)) });
  } catch (error) { fail(res, error); }
};

export const createCompanyWindow = async (req, res) => {
  try {
    const { reservationId, companyId } = req.body ?? {};
    if (!UUID.test(String(reservationId ?? '')) || !UUID.test(String(companyId ?? ''))) return res.status(400).json({ message: 'reservationId and companyId are required' });
    const [reservation] = await db.select().from(reservations).where(eq(reservations.id, reservationId));
    if (!reservation) return res.status(404).json({ message: 'Reservation not found' });
    const [company] = await db.select().from(companies).where(eq(companies.id, companyId));
    if (!company) return res.status(404).json({ message: 'Company not found' });
    if (!company.active) return res.status(400).json({ message: `${company.name} is switched off.` });
    const [existing] = await db.select({ id: folioWindows.id }).from(folioWindows)
      .where(and(eq(folioWindows.reservationId, reservationId), eq(folioWindows.billTo, 'company'), eq(folioWindows.companyId, companyId)));
    if (existing) return res.status(409).json({ message: `${company.name} already has a window on this stay.` });
    const label = String(req.body.label ?? '').trim().slice(0, 80) || company.name;
    const [window] = await db.insert(folioWindows).values({ reservationId, billTo: 'company', companyId, label }).returning();
    const created = (await describeWindows(reservationId)).find((w) => w.id === window.id);
    res.status(201).json({ window: toClient(created) });
  } catch (error) { fail(res, error); }
};

export const deleteWindow = async (req, res) => {
  try {
    const [window] = await db.select().from(folioWindows).where(eq(folioWindows.id, req.params.id));
    if (!window) return res.status(404).json({ message: 'Window not found' });
    if (window.billTo === 'guest') return res.status(400).json({ message: "The guest's window cannot be removed." });
    await rerouteStay(window.reservationId, async (tx) => {
      const invoice = await invoiceOfWindow(window, tx);
      if (invoice) {
        const [payment] = await tx.select({ id: invoicePayments.id }).from(invoicePayments).where(eq(invoicePayments.invoiceId, invoice.id)).limit(1);
        if (payment) throw new PaymentError(409, `${invoice.invoiceNumber} has payments on it, so this window cannot be removed.`);
        await tx.delete(invoiceLineItems).where(eq(invoiceLineItems.invoiceId, invoice.id));
        await tx.delete(invoices).where(eq(invoices.id, invoice.id));
      }
      await tx.update(folios).set({ windowId: null }).where(eq(folios.windowId, window.id));
      await tx.update(reservations).set({ roomWindowId: null }).where(eq(reservations.roomWindowId, window.id));
      await tx.delete(folioWindows).where(eq(folioWindows.id, window.id));
    });
    res.json({ message: 'Window removed' });
  } catch (error) { fail(res, error); }
};

export const moveCharge = async (req, res) => {
  try {
    const [charge] = await db.select().from(folios).where(eq(folios.id, req.params.id));
    if (!charge) return res.status(404).json({ message: 'Charge not found' });
    await rerouteStay(charge.reservationId, async (tx) => {
      const target = await windowOfStay(tx, charge.reservationId, req.body?.windowId);
      const [from] = charge.windowId ? await tx.select().from(folioWindows).where(eq(folioWindows.id, charge.windowId)) : [await guestWindow(charge.reservationId, tx)];
      await assertOpen(tx, target);
      await assertOpen(tx, from);
      await tx.update(folios).set({ windowId: stored(target), updatedAt: new Date() }).where(eq(folios.id, charge.id));
    });
    const [updated] = await db.select().from(folios).where(eq(folios.id, charge.id));
    res.json({ charge: toClient(updated) });
  } catch (error) { fail(res, error); }
};

export const splitCharge = async (req, res) => {
  try {
    const [charge] = await db.select().from(folios).where(eq(folios.id, req.params.id));
    if (!charge) return res.status(404).json({ message: 'Charge not found' });
    const amount = cents(req.body?.amount);
    if (typeof req.body?.amount === 'boolean' || req.body?.amount == null || !Number.isFinite(Number(req.body.amount)) || !(amount > 0) || !(amount < charge.amount)) {
      return res.status(400).json({ message: `Enter an amount above 0 and below ${charge.amount.toFixed(2)}.` });
    }
    let movedId;
    await rerouteStay(charge.reservationId, async (tx) => {
      const target = await windowOfStay(tx, charge.reservationId, req.body?.windowId);
      const [from] = charge.windowId ? await tx.select().from(folioWindows).where(eq(folioWindows.id, charge.windowId)) : [await guestWindow(charge.reservationId, tx)];
      await assertOpen(tx, target);
      await assertOpen(tx, from);
      await tx.update(folios).set({ amount: cents(charge.amount - amount), updatedAt: new Date() }).where(eq(folios.id, charge.id));
      const [part] = await tx.insert(folios).values({
        reservationId: charge.reservationId, description: charge.description, category: charge.category, addedById: charge.addedById,
        amount, windowId: stored(target),
      }).returning();
      movedId = part.id;
    });
    const [kept] = await db.select().from(folios).where(eq(folios.id, charge.id));
    const [moved] = await db.select().from(folios).where(eq(folios.id, movedId));
    res.json({ charge: toClient(kept), moved: toClient(moved) });
  } catch (error) { fail(res, error); }
};

export const moveRoomBlock = async (req, res) => {
  try {
    const reservationId = req.params.id;
    const [reservation] = await db.select().from(reservations).where(eq(reservations.id, reservationId));
    if (!reservation) return res.status(404).json({ message: 'Reservation not found' });
    await rerouteStay(reservationId, async (tx) => {
      const target = await windowOfStay(tx, reservationId, req.body?.windowId);
      const [current] = reservation.roomWindowId ? await tx.select().from(folioWindows).where(eq(folioWindows.id, reservation.roomWindowId)) : [await guestWindow(reservationId, tx)];
      await assertOpen(tx, target);
      if (current) await assertOpen(tx, current);
      await tx.update(reservations).set({ roomWindowId: stored(target) }).where(eq(reservations.id, reservationId));
    });
    res.json({ windows: toClient(await describeWindows(reservationId)) });
  } catch (error) { fail(res, error); }
};
