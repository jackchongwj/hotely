import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { companies, folios, folioWindows, invoiceLineItems, invoicePayments, invoices, reservations } from '../db/schema.js';
import { toClient } from '../utils/serialize.js';
import { guestWindow, invoiceOfWindow, roomBlockIn } from '../services/folioWindows.service.js';
import { ensureOwedInvoice, lockStay, refreshStayInvoices, windowFigures, writeInvoiceFigures } from './invoice.controller.js';
import { companyWindowOf } from '../services/routingRules.service.js';
import { PaymentError, settleInvoiceIn } from '../services/payments.service.js';

const db = getDb();
const cents = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const fail = (res, error) => {
  if (error instanceof PaymentError) return res.status(error.status).json({ message: error.message });
  return res.status(400).json({ message: error.message });
};

/** Every window of a stay with what it carries and its invoice, if it has one. The guest's window always comes first. */
const present = async (window, companyName, q, extra = {}) => {
  const invoice = await invoiceOfWindow(window, q);
  return {
    id: window.id,
    reservationId: window.reservationId,
    master: window.reservationId === null,
    billTo: window.billTo,
    label: window.label,
    company: window.companyId ? { id: window.companyId, name: companyName } : null,
    invoice: invoice ? { id: invoice.id, invoiceNumber: invoice.invoiceNumber, total: invoice.total, balance: invoice.balance, amountPaid: invoice.amountPaid, status: invoice.status } : null,
    ...extra,
  };
};

const describeWindows = async (reservationId, q = db) => {
  await guestWindow(reservationId, q);
  const [reservation] = await q.select().from(reservations).where(eq(reservations.id, reservationId));
  const own = await q.select({ window: folioWindows, companyName: companies.name }).from(folioWindows)
    .leftJoin(companies, eq(folioWindows.companyId, companies.id))
    .where(eq(folioWindows.reservationId, reservationId)).orderBy(asc(folioWindows.createdAt));
  const masters = reservation.companyId
    ? await q.select({ window: folioWindows, companyName: companies.name }).from(folioWindows)
      .leftJoin(companies, eq(folioWindows.companyId, companies.id))
      .where(and(isNull(folioWindows.reservationId), eq(folioWindows.companyId, reservation.companyId))).orderBy(asc(folioWindows.createdAt))
    : [];
  const ordered = [...own.filter((r) => r.window.billTo === 'guest'), ...own.filter((r) => r.window.billTo !== 'guest'), ...masters];
  return Promise.all(ordered.map(({ window, companyName }) => present(window, companyName, q, { roomBlock: roomBlockIn(reservation, window) })));
};

/** A company's master folios, each with how many stays are on it. */
const describeMasters = async (companyId) => {
  const rows = await db.select({ window: folioWindows, companyName: companies.name }).from(folioWindows)
    .leftJoin(companies, eq(folioWindows.companyId, companies.id))
    .where(and(isNull(folioWindows.reservationId), eq(folioWindows.companyId, companyId))).orderBy(asc(folioWindows.createdAt));
  return Promise.all(rows.map(async ({ window, companyName }) => {
    const stays = await staysOnMaster(window.id);
    return present(window, companyName, db, { stays: stays.length });
  }));
};

/** The stays that send their room block or an extra to this master folio. */
const staysOnMaster = async (windowId, q = db) => [...new Set([
  ...(await q.select({ id: reservations.id }).from(reservations).where(eq(reservations.roomWindowId, windowId))).map((r) => r.id),
  ...(await q.select({ id: folios.reservationId }).from(folios).where(eq(folios.windowId, windowId))).map((r) => r.id),
])].sort();

/** The master folios a stay currently sends anything to. */
const mastersOfStay = async (q, reservationId) => {
  const fromRoom = await q.select({ id: reservations.roomWindowId }).from(reservations).where(eq(reservations.id, reservationId));
  const fromExtras = await q.select({ id: folios.windowId }).from(folios).where(and(eq(folios.reservationId, reservationId), isNotNull(folios.windowId)));
  const ids = [...new Set([...fromRoom, ...fromExtras].map((r) => r.id).filter(Boolean))];
  if (!ids.length) return [];
  return (await q.select({ id: folioWindows.id }).from(folioWindows).where(and(inArray(folioWindows.id, ids), isNull(folioWindows.reservationId)))).map((w) => w.id);
};

/**
 * Changes how a stay's charges are routed, then brings every invoice of the stay in line with it, all or nothing.
 * A change that would leave an invoice worth less than what has been paid on it is refused, and so is one touching a voided invoice.
 */
const rerouteStay = async (reservationId, mutate) => {
  const billed = await rerouteStayIn(reservationId, mutate);
  for (const id of billed) await ensureOwedInvoice(id);
};

const rerouteStayIn = async (reservationId, mutate) => db.transaction(async (tx) => {
  await lockStay(tx, reservationId);
  const before = await mastersOfStay(tx, reservationId);
  for (const id of before.sort()) await lockStay(tx, `master:${id}`);
  await mutate(tx);
  const after = await mastersOfStay(tx, reservationId);
  for (const id of after.filter((x) => !before.includes(x)).sort()) await lockStay(tx, `master:${id}`);
  const masterIds = [...new Set([...before, ...after])];
  const windows = [
    ...await tx.select().from(folioWindows).where(eq(folioWindows.reservationId, reservationId)),
    ...(masterIds.length ? await tx.select().from(folioWindows).where(inArray(folioWindows.id, masterIds)) : []),
  ];
  for (const window of windows) {
    const invoice = await invoiceOfWindow(window, tx);
    if (!invoice || invoice.status === 'void') continue;
    const figures = await windowFigures(window, tx);
    if (cents(figures.taxes.total) < cents(invoice.amountPaid)) {
      throw new PaymentError(409, `${invoice.invoiceNumber} has already been paid ${cents(invoice.amountPaid).toFixed(2)}, which is more than it would be worth after this change. Refund the payment first.`);
    }
    await writeInvoiceFigures(tx, invoice.id, figures);
    await settleInvoiceIn(tx, invoice.id);
  }
  return windows.filter((w) => w.billTo === 'company').map((w) => w.id);
});

/** What the guest's own window is worth right now. */
const invoiceWorth = async (q, reservationId, window) => (await windowFigures(window, q)).taxes.total;

/** A window a stay may route to: one of its own, or a master folio of the company it is booked to. */
const windowOfStay = async (q, reservationId, windowId) => {
  if (!UUID.test(String(windowId ?? ''))) throw new PaymentError(400, 'Choose a window.');
  const [window] = await q.select().from(folioWindows).where(eq(folioWindows.id, windowId));
  if (window?.reservationId === reservationId) return window;
  if (window && window.reservationId === null) {
    const [stay] = await q.select({ companyId: reservations.companyId }).from(reservations).where(eq(reservations.id, reservationId));
    if (stay?.companyId && stay.companyId === window.companyId) return window;
    throw new PaymentError(400, 'This stay is not booked to the company of that master folio, so it cannot be billed there.');
  }
  throw new PaymentError(400, 'That window does not belong to this stay.');
};

const assertOpen = async (q, window) => {
  const invoice = await invoiceOfWindow(window, q);
  if (invoice?.status === 'void') throw new PaymentError(409, `${invoice.invoiceNumber} is void, so nothing can be moved to or from it.`);
};

/** The window id to store: the guest's window is stored as null, the same as "never routed". */
const stored = (window) => (window.billTo === 'guest' ? null : window.id);

export const listWindows = async (req, res) => {
  try {
    const { reservationId, companyId } = req.query;
    if (!reservationId && UUID.test(String(companyId ?? ''))) return res.json({ windows: toClient(await describeMasters(companyId)) });
    if (!UUID.test(String(reservationId ?? ''))) return res.status(400).json({ message: 'reservationId or companyId is required' });
    const [reservation] = await db.select({ id: reservations.id }).from(reservations).where(eq(reservations.id, reservationId));
    if (!reservation) return res.status(404).json({ message: 'Reservation not found' });
    res.json({ windows: toClient(await describeWindows(reservationId)) });
  } catch (error) { fail(res, error); }
};

const createMasterWindow = async (req, res) => {
  const { companyId } = req.body ?? {};
  const label = String(req.body?.label ?? '').trim().slice(0, 80);
  if (!UUID.test(String(companyId ?? ''))) return res.status(400).json({ message: 'companyId is required' });
  if (!label) return res.status(400).json({ message: 'Give the master folio a name, e.g. the event it is for.' });
  const [company] = await db.select().from(companies).where(eq(companies.id, companyId));
  if (!company) return res.status(404).json({ message: 'Company not found' });
  if (!company.active) return res.status(400).json({ message: `${company.name} is switched off.` });
  const [same] = await db.select({ id: folioWindows.id }).from(folioWindows)
    .where(and(isNull(folioWindows.reservationId), eq(folioWindows.companyId, companyId), sql`lower(${folioWindows.label}) = ${label.toLowerCase()}`));
  if (same) return res.status(409).json({ message: `${company.name} already has a master folio called "${label}".` });
  const [window] = await db.insert(folioWindows).values({ reservationId: null, billTo: 'company', companyId, label }).returning();
  res.status(201).json({ window: toClient(await present(window, company.name, db, { stays: 0 })) });
};

export const createCompanyWindow = async (req, res) => {
  try {
    const { reservationId, companyId } = req.body ?? {};
    if (!reservationId) return await createMasterWindow(req, res);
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

/** A master folio goes: its stays take their charges back, so their own invoices are brought up to date afterwards. */
const removeMaster = async (window, res) => {
  const stays = await staysOnMaster(window.id);
  await db.transaction(async (tx) => {
    for (const id of stays) await lockStay(tx, id);
    await lockStay(tx, `master:${window.id}`);
    const invoice = await invoiceOfWindow(window, tx);
    if (invoice) {
      const [payment] = await tx.select({ id: invoicePayments.id }).from(invoicePayments).where(eq(invoicePayments.invoiceId, invoice.id)).limit(1);
      if (payment) throw new PaymentError(409, `${invoice.invoiceNumber} has payments on it, so this master folio cannot be removed.`);
      await tx.delete(invoiceLineItems).where(eq(invoiceLineItems.invoiceId, invoice.id));
      await tx.delete(invoices).where(eq(invoices.id, invoice.id));
    }
    await tx.update(folios).set({ windowId: null }).where(eq(folios.windowId, window.id));
    await tx.update(reservations).set({ roomWindowId: null }).where(eq(reservations.roomWindowId, window.id));
    await tx.delete(folioWindows).where(eq(folioWindows.id, window.id));
  });
  for (const id of stays) await refreshStayInvoices(id);
  res.json({ message: 'Master folio removed' });
};

export const deleteWindow = async (req, res) => {
  try {
    const [window] = await db.select().from(folioWindows).where(eq(folioWindows.id, req.params.id));
    if (!window) return res.status(404).json({ message: 'Window not found' });
    if (window.billTo === 'guest') return res.status(400).json({ message: "The guest's window cannot be removed." });
    if (window.reservationId === null) return await removeMaster(window, res);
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

/**
 * "The company pays for this stay": the room and every charge go to the company window. Only while nothing has been paid on
 * the guest's bill, since a payment cannot follow a charge to another invoice.
 */
export const transferToCompany = async (req, res) => {
  try {
    const reservationId = req.params.id;
    const [reservation] = await db.select().from(reservations).where(eq(reservations.id, reservationId));
    if (!reservation) return res.status(404).json({ message: 'Reservation not found' });
    if (!reservation.companyId) return res.status(400).json({ message: 'This stay is not booked to a company.' });
    const [company] = await db.select().from(companies).where(eq(companies.id, reservation.companyId));
    if (!company?.active) return res.status(400).json({ message: `${company?.name ?? 'The company'} is switched off, so it cannot take this bill.` });
    await rerouteStay(reservationId, async (tx) => {
      const mine = await guestWindow(reservationId, tx);
      const [guestInvoice] = await tx.select().from(invoices).where(eq(invoices.windowId, mine.id));
      const [legacy] = guestInvoice ? [] : await tx.select().from(invoices).where(and(eq(invoices.reservationId, reservationId), isNull(invoices.windowId)));
      const owned = guestInvoice ?? legacy;
      if (owned && cents(owned.amountPaid) > 0) throw new PaymentError(409, `${owned.invoiceNumber} has already been paid ${cents(owned.amountPaid).toFixed(2)}, so its charges cannot all move to the company. Move the charges you want billed to the company by hand instead.`);
      if (owned?.status === 'void') throw new PaymentError(409, `${owned.invoiceNumber} is void.`);
      const worth = await invoiceWorth(tx, reservationId, mine);
      if (!(worth > 0)) throw new PaymentError(400, 'There is nothing on the guest\'s bill to transfer.');
      const target = await companyWindowOf(tx, reservationId, company);
      await assertOpen(tx, target);
      await tx.update(reservations).set({ roomWindowId: target.id }).where(eq(reservations.id, reservationId));
      await tx.update(folios).set({ windowId: target.id }).where(eq(folios.reservationId, reservationId));
    });
    res.json({ windows: toClient(await describeWindows(reservationId)) });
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
