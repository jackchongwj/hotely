import { and, asc, desc, eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { guests, guestCards } from '../db/schema.js';
import { toClient } from '../utils/serialize.js';

const db = getDb();

// Only what is safe to keep on file. The full number and the security code are never accepted, stored or returned.
export const BRANDS = ['Visa', 'Mastercard', 'American Express', 'UnionPay', 'JCB', 'Other'];
const MAX_CARDS = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const bad = (status, message) => Object.assign(new Error(message), { status });
const shape = ({ addedById, ...card }) => card;

const guestOrThrow = async (id) => {
  if (!UUID.test(id ?? '')) throw bad(404, 'Guest not found');
  const [guest] = await db.select().from(guests).where(eq(guests.id, id));
  if (!guest) throw bad(404, 'Guest not found');
  return guest;
};

const fail = (res, error) => {
  if (error.status) return res.status(error.status).json({ message: error.message });
  console.error('[guest cards]', error);
  res.status(500).json({ message: 'Something went wrong with the saved cards.' });
};

const cleaned = (body) => {
  const holderName = String(body?.holderName ?? '').trim();
  const brand = String(body?.brand ?? '');
  const last4 = String(body?.last4 ?? '').trim();
  const expiryMonth = Number(body?.expiryMonth);
  const expiryYear = Number(body?.expiryYear);
  if (!holderName || holderName.length > 80) throw bad(400, 'Enter the name on the card (up to 80 characters).');
  if (!BRANDS.includes(brand)) throw bad(400, `Card brand must be one of: ${BRANDS.join(', ')}.`);
  if (!/^\d{4}$/.test(last4)) throw bad(400, 'Enter only the last 4 digits of the card. Full card numbers are never stored.');
  if (!Number.isInteger(expiryMonth) || expiryMonth < 1 || expiryMonth > 12) throw bad(400, 'Expiry month must be 1 to 12.');
  if (!Number.isInteger(expiryYear) || expiryYear < 2000 || expiryYear > 2100) throw bad(400, 'Enter the four-digit expiry year.');
  const now = new Date();
  if (expiryYear < now.getFullYear() || (expiryYear === now.getFullYear() && expiryMonth < now.getMonth() + 1)) throw bad(400, 'That card has expired.');
  return { holderName, brand, last4, expiryMonth, expiryYear };
};

const cardsOf = (guestId) => db.select().from(guestCards).where(eq(guestCards.guestId, guestId)).orderBy(desc(guestCards.isDefault), asc(guestCards.createdAt));

export const listCards = async (req, res) => {
  try {
    await guestOrThrow(req.params.id);
    res.json({ cards: toClient((await cardsOf(req.params.id)).map(shape)) });
  } catch (error) { fail(res, error); }
};

export const addCard = async (req, res) => {
  try {
    const guest = await guestOrThrow(req.params.id);
    const values = cleaned(req.body);
    const existing = await cardsOf(guest.id);
    if (existing.length >= MAX_CARDS) throw bad(400, `A guest can have at most ${MAX_CARDS} saved cards. Remove one first.`);
    if (existing.some((c) => c.brand === values.brand && c.last4 === values.last4 && c.expiryMonth === values.expiryMonth && c.expiryYear === values.expiryYear)) {
      throw bad(409, 'That card is already saved for this guest.');
    }
    const [card] = await db.insert(guestCards).values({ ...values, guestId: guest.id, isDefault: existing.length === 0, addedById: req.user?.id ?? null }).returning();
    res.status(201).json({ card: toClient(shape(card)) });
  } catch (error) { fail(res, error); }
};

export const makeCardDefault = async (req, res) => {
  try {
    const guest = await guestOrThrow(req.params.id);
    if (!UUID.test(req.params.cardId ?? '')) throw bad(404, 'Card not found');
    await db.transaction(async (tx) => {
      const [card] = await tx.select().from(guestCards).where(and(eq(guestCards.id, req.params.cardId), eq(guestCards.guestId, guest.id)));
      if (!card) throw bad(404, 'Card not found');
      await tx.update(guestCards).set({ isDefault: false }).where(eq(guestCards.guestId, guest.id));
      await tx.update(guestCards).set({ isDefault: true }).where(eq(guestCards.id, card.id));
    });
    res.json({ cards: toClient((await cardsOf(guest.id)).map(shape)) });
  } catch (error) { fail(res, error); }
};

export const removeCard = async (req, res) => {
  try {
    const guest = await guestOrThrow(req.params.id);
    if (!UUID.test(req.params.cardId ?? '')) throw bad(404, 'Card not found');
    await db.transaction(async (tx) => {
      const [card] = await tx.select().from(guestCards).where(and(eq(guestCards.id, req.params.cardId), eq(guestCards.guestId, guest.id)));
      if (!card) throw bad(404, 'Card not found');
      await tx.delete(guestCards).where(eq(guestCards.id, card.id));
      if (card.isDefault) {
        const [next] = await tx.select().from(guestCards).where(eq(guestCards.guestId, guest.id)).orderBy(asc(guestCards.createdAt)).limit(1);
        if (next) await tx.update(guestCards).set({ isDefault: true }).where(eq(guestCards.id, next.id));
      }
    });
    res.json({ message: 'Card removed' });
  } catch (error) { fail(res, error); }
};
