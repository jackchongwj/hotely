import { asc, eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { folios, reservations, users } from '../db/schema.js';
import { toClient } from '../utils/serialize.js';
import { ensureOwedInvoice, refreshStayInvoices } from './invoice.controller.js';
import { windowForCharge } from '../services/routingRules.service.js';

const db = getDb();

// The charge is already saved, so a failure to update the invoices must not turn the request into an error; the night audit tries again.
const refreshInvoicesQuietly = (reservationId, windowIds = []) =>
  refreshStayInvoices(reservationId, windowIds).catch((err) => console.error('Could not refresh the invoices of a stay after a folio change:', err.message));

export const getFolioCharges = async (req, res) => {
  try {
    const { reservationId } = req.query;
    if (!reservationId) return res.status(400).json({ message: 'reservationId is required' });

    const rows = await db.select({
      id: folios.id,
      reservationId: folios.reservationId,
      description: folios.description,
      amount: folios.amount,
      category: folios.category,
      windowId: folios.windowId,
      createdAt: folios.createdAt,
      addedByFname: users.fname,
      addedByLname: users.lname,
    }).from(folios)
      .leftJoin(users, eq(folios.addedById, users.id))
      .where(eq(folios.reservationId, reservationId))
      .orderBy(asc(folios.createdAt));

    const charges = rows.map(({ addedByFname, addedByLname, ...rest }) => ({
      ...rest,
      addedBy: addedByFname ? { fname: addedByFname, lname: addedByLname } : null,
    }));
    const total = charges.reduce((s, c) => s + c.amount, 0);
    res.json({ charges: toClient(charges), total });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const addFolioCharge = async (req, res) => {
  try {
    const { reservationId, description, amount, category } = req.body;
    if (!reservationId || !description || amount == null) {
      return res.status(400).json({ message: 'reservationId, description, and amount are required' });
    }
    const [reservation] = await db.select().from(reservations).where(eq(reservations.id, reservationId));
    if (!reservation) return res.status(404).json({ message: 'Reservation not found' });
    if (reservation.checkedOut || reservation.cancelled) {
      return res.status(400).json({ message: 'Cannot add charges to a checked-out or cancelled reservation' });
    }
    const kind = category ?? 'Other';
    const windowId = await windowForCharge(reservation, kind);
    const [charge] = await db.insert(folios).values({
      reservationId, description, amount: Number(amount), category: kind,
      addedById: req.user?.id, windowId,
    }).returning();
    await refreshInvoicesQuietly(reservationId, [windowId]);
    if (windowId) await ensureOwedInvoice(windowId);
    res.status(201).json({ charge: toClient(charge) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

export const deleteFolioCharge = async (req, res) => {
  try {
    const [charge] = await db.delete(folios).where(eq(folios.id, req.params.id)).returning();
    if (!charge) return res.status(404).json({ message: 'Charge not found' });
    await refreshInvoicesQuietly(charge.reservationId, [charge.windowId]);
    res.json({ message: 'Charge removed' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};
