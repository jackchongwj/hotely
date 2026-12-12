import { and, asc, count, eq, ilike, or } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { inventory } from '../db/schema.js';
import { toClient } from '../utils/serialize.js';
import { notifyAll } from '../services/notification.service.js';

const db = getDb();
const LOW_STOCK_THRESHOLD = 10;

export const getAllInventoryItems = async (req, res) => {
  try {
    const page   = Math.max(1, parseInt(req.query.page)  || 1);
    const limit  = Math.min(200, Math.max(1, parseInt(req.query.limit) || 20));
    const search = req.query.search?.trim();
    const type   = req.query.type?.trim();
    const skip   = (page - 1) * limit;

    const conditions = [];
    if (search) conditions.push(or(ilike(inventory.name, `%${search}%`), ilike(inventory.code, `%${search}%`)));
    if (type && type !== 'all') conditions.push(eq(inventory.type, type));
    const where = conditions.length ? and(...conditions) : undefined;

    const [rows, [{ total }]] = await Promise.all([
      db.select().from(inventory).where(where).orderBy(asc(inventory.name)).offset(skip).limit(limit),
      db.select({ total: count() }).from(inventory).where(where),
    ]);

    res.status(200).json({ inventory: toClient(rows), total, page, pages: Math.ceil(total / limit) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

export const createInventoryItem = async (req, res) => {
  try {
    const [item] = await db.insert(inventory).values(req.body).returning();

    if (item.amount <= LOW_STOCK_THRESHOLD) {
      notifyAll('low_stock', 'Low Stock',
        `${item.name} is low (${item.amount} remaining)`,
        '/rooms/inventory').catch(() => {});
    }

    res.status(201).json({ message: 'Item created successfully', inventory: toClient(item) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

export const updateInventoryItem = async (req, res) => {
  try {
    const { id } = req.params;
    const [before] = await db.select().from(inventory).where(eq(inventory.id, id));
    const [item] = await db.update(inventory).set(req.body).where(eq(inventory.id, id)).returning();
    if (!item) throw new Error('Item not found');

    // Notify when quantity drops to/below threshold (and is lower than before)
    const newAmt = item.amount;
    const oldAmt = before?.amount ?? Infinity;
    if (newAmt <= LOW_STOCK_THRESHOLD && newAmt < oldAmt) {
      notifyAll('low_stock', 'Low Stock',
        `${item.name} is running low (${newAmt} remaining)`,
        '/rooms/inventory').catch(() => {});
    }

    res.status(200).json({ message: 'Item updated successfully', inventory: toClient(item) });
  } catch (error) {
    res.status(404).json({ message: error.message });
  }
};

export const deleteInventoryItem = async (req, res) => {
  try {
    const { id } = req.params;
    const [item] = await db.delete(inventory).where(eq(inventory.id, id)).returning();
    if (!item) throw new Error('Item not found');
    res.status(200).json({ message: 'Item deleted successfully', inventory: toClient(item) });
  } catch (error) {
    res.status(404).json({ message: error.message });
  }
};
