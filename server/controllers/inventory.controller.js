import { and, asc, count, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { inventory, inventoryMovements, stockCounts, stockCountLines, users } from '../db/schema.js';
import { toClient } from '../utils/serialize.js';
import { sortClause } from '../utils/sorting.js';
import { notifyAll } from '../services/notification.service.js';

const db = getDb();
const LOW_STOCK_THRESHOLD = 10;

// Stock levels for the whole inventory (the list endpoint is paged). Keep the thresholds in step with the client badges.
export const getInventorySummary = async (req, res) => {
  try {
    const [counts, types] = await Promise.all([
      db.select({
        total: count(),
        critical: sql`count(*) filter (where ${inventory.amount} <= 10)`.mapWith(Number),
        low: sql`count(*) filter (where ${inventory.amount} > 10 and ${inventory.amount} <= 30)`.mapWith(Number),
        inStock: sql`count(*) filter (where ${inventory.amount} > 30)`.mapWith(Number),
      }).from(inventory),
      db.selectDistinct({ type: inventory.type }).from(inventory).orderBy(asc(inventory.type)),
    ]);
    res.status(200).json({ ...counts[0], types: types.map((t) => t.type) });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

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
      db.select().from(inventory).where(where)
        .orderBy(...sortClause(req.query, { code: inventory.code, name: inventory.name, type: inventory.type, amount: inventory.amount, price: inventory.price }, 'name', inventory.id))
        .offset(skip).limit(limit),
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
    const userId = req.user?.id ?? null;
    const [before] = await db.select().from(inventory).where(eq(inventory.id, id));
    if (!before) throw new Error('Item not found');

    const item = await db.transaction(async (tx) => {
      const [updated] = await tx.update(inventory).set(req.body).where(eq(inventory.id, id)).returning();
      // A hand-edited quantity is an adjustment, and belongs in the history like any other.
      if (typeof updated.amount === 'number' && updated.amount !== before.amount) {
        await tx.insert(inventoryMovements).values({
          inventoryId: id, kind: 'adjusted', quantity: updated.amount - before.amount, balanceAfter: updated.amount,
          reason: 'Quantity edited on the item', userId,
        });
      }
      return updated;
    });

    // Notify when quantity drops to/below threshold (and is lower than before)
    if (item.amount <= LOW_STOCK_THRESHOLD && item.amount < before.amount) {
      notifyAll('low_stock', 'Low Stock',
        `${item.name} is running low (${item.amount} remaining)`,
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

// ── Stock movements ──────────────────────────────────────────────────────────

export const recordMovement = async (req, res) => {
  try {
    const { id } = req.params;
    const { kind, reason = '' } = req.body;
    const quantity = Number(req.body.quantity);
    if (!['received', 'used'].includes(kind)) return res.status(422).json({ message: 'Kind must be "received" or "used"' });
    if (!(quantity > 0)) return res.status(422).json({ message: 'Quantity must be more than zero' });
    const delta = kind === 'used' ? -quantity : quantity;

    const result = await db.transaction(async (tx) => {
      // The WHERE keeps stock from going below zero even with two people using it at once.
      const [item] = await tx.update(inventory).set({ amount: sql`${inventory.amount} + ${delta}` })
        .where(and(eq(inventory.id, id), sql`${inventory.amount} + ${delta} >= 0`)).returning();
      if (!item) return null;
      const [movement] = await tx.insert(inventoryMovements).values({
        inventoryId: id, kind, quantity: delta, balanceAfter: item.amount, reason: String(reason).slice(0, 200), userId: req.user?.id ?? null,
      }).returning();
      return { item, movement };
    });

    if (!result) {
      const [exists] = await db.select({ id: inventory.id, amount: inventory.amount }).from(inventory).where(eq(inventory.id, id));
      if (!exists) return res.status(404).json({ message: 'Item not found' });
      return res.status(409).json({ message: `Only ${exists.amount} in stock` });
    }
    if (result.item.amount <= LOW_STOCK_THRESHOLD && delta < 0) {
      notifyAll('low_stock', 'Low Stock', `${result.item.name} is running low (${result.item.amount} remaining)`, '/rooms/inventory').catch(() => {});
    }
    res.status(201).json({ message: 'Stock updated', inventory: toClient(result.item), movement: toClient(result.movement) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

export const getItemMovements = async (req, res) => {
  try {
    const rows = await db.select({
      id: inventoryMovements.id, kind: inventoryMovements.kind, quantity: inventoryMovements.quantity,
      balanceAfter: inventoryMovements.balanceAfter, reason: inventoryMovements.reason, createdAt: inventoryMovements.createdAt,
      userFirst: users.fname, userLast: users.lname,
    }).from(inventoryMovements).leftJoin(users, eq(inventoryMovements.userId, users.id))
      .where(eq(inventoryMovements.inventoryId, req.params.id)).orderBy(desc(inventoryMovements.createdAt)).limit(100);
    res.json({ movements: toClient(rows.map(({ userFirst, userLast, ...m }) => ({ ...m, by: userFirst ? `${userFirst} ${userLast}` : null }))) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

// ── Stock counts and discrepancy report ──────────────────────────────────────

export const createStockCount = async (req, res) => {
  try {
    const lines = req.body.lines;
    if (!Array.isArray(lines) || lines.length === 0) return res.status(422).json({ message: 'Count at least one item' });
    const bad = lines.find((l) => !l?.inventoryId || typeof l.counted !== 'number' || !Number.isFinite(l.counted) || l.counted < 0);
    if (bad) return res.status(422).json({ message: 'Each line needs an item and a counted quantity of zero or more' });
    const ids = [...new Set(lines.map((l) => l.inventoryId))];
    const items = await db.select().from(inventory).where(inArray(inventory.id, ids));
    if (items.length !== ids.length) return res.status(404).json({ message: 'One of the items no longer exists' });
    const byId = Object.fromEntries(items.map((i) => [i.id, i]));

    const count = await db.transaction(async (tx) => {
      const [created] = await tx.insert(stockCounts).values({ note: String(req.body.note ?? '').slice(0, 200), countedById: req.user?.id ?? null }).returning();
      await tx.insert(stockCountLines).values(ids.map((inventoryId) => ({
        countId: created.id, inventoryId,
        expected: byId[inventoryId].amount, counted: lines.findLast((l) => l.inventoryId === inventoryId).counted, unitPrice: byId[inventoryId].price,
      })));
      return created;
    });
    req.auditDetail = { action: 'inventory.count', description: `Stock count recorded (${ids.length} items)`, entityType: 'inventory', entityId: count.id };
    res.status(201).json({ message: 'Count recorded', count: toClient(count) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

export const getStockCounts = async (req, res) => {
  try {
    const rows = await db.select({
      id: stockCounts.id, note: stockCounts.note, status: stockCounts.status, createdAt: stockCounts.createdAt, appliedAt: stockCounts.appliedAt,
      itemsCounted: sql`count(${stockCountLines.id})::int`,
      itemsWithVariance: sql`count(*) filter (where ${stockCountLines.counted} <> ${stockCountLines.expected})::int`,
      netValue: sql`coalesce(sum((${stockCountLines.counted} - ${stockCountLines.expected}) * ${stockCountLines.unitPrice}), 0)::float`,
      shortValue: sql`coalesce(sum(least(${stockCountLines.counted} - ${stockCountLines.expected}, 0) * ${stockCountLines.unitPrice}), 0)::float`,
      countedFirst: users.fname, countedLast: users.lname,
    }).from(stockCounts)
      .leftJoin(stockCountLines, eq(stockCountLines.countId, stockCounts.id))
      .leftJoin(users, eq(stockCounts.countedById, users.id))
      .groupBy(stockCounts.id, users.fname, users.lname)
      .orderBy(desc(stockCounts.createdAt)).limit(100);
    res.json({ counts: toClient(rows.map(({ countedFirst, countedLast, ...c }) => ({ ...c, countedBy: countedFirst ? `${countedFirst} ${countedLast}` : null }))) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

export const getStockCount = async (req, res) => {
  try {
    const [count] = await db.select().from(stockCounts).where(eq(stockCounts.id, req.params.id));
    if (!count) return res.status(404).json({ message: 'Count not found' });
    const rows = await db.select({
      id: stockCountLines.id, inventoryId: stockCountLines.inventoryId, code: inventory.code, name: inventory.name, type: inventory.type,
      expected: stockCountLines.expected, counted: stockCountLines.counted, unitPrice: stockCountLines.unitPrice,
    }).from(stockCountLines).innerJoin(inventory, eq(stockCountLines.inventoryId, inventory.id))
      .where(eq(stockCountLines.countId, count.id)).orderBy(asc(inventory.name));
    const lines = rows.map((l) => ({ ...l, variance: l.counted - l.expected, varianceValue: +((l.counted - l.expected) * l.unitPrice).toFixed(2) }));
    res.json({ count: toClient(count), lines: toClient(lines) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

export const applyStockCount = async (req, res) => {
  try {
    const { id } = req.params;
    const outcome = await db.transaction(async (tx) => {
      // Claiming the count first makes a double click, or two admins, apply it once.
      const [claimed] = await tx.update(stockCounts)
        .set({ status: 'applied', appliedById: req.user?.id ?? null, appliedAt: new Date() })
        .where(and(eq(stockCounts.id, id), eq(stockCounts.status, 'open'))).returning();
      if (!claimed) return null;
      const lines = await tx.select().from(stockCountLines).where(eq(stockCountLines.countId, id));
      let adjusted = 0;
      for (const line of lines) {
        const variance = line.counted - line.expected;
        if (variance === 0) continue;
        // Apply the variance, not the counted total, so sales since the count are kept.
        const [item] = await tx.update(inventory).set({ amount: sql`greatest(${inventory.amount} + ${variance}, 0)` })
          .where(eq(inventory.id, line.inventoryId)).returning();
        await tx.insert(inventoryMovements).values({
          inventoryId: line.inventoryId, kind: 'count', quantity: variance, balanceAfter: item.amount,
          reason: `Stock count${claimed.note ? `: ${claimed.note}` : ''}`, userId: req.user?.id ?? null,
        });
        adjusted += 1;
      }
      return { adjusted };
    });
    if (!outcome) {
      const [exists] = await db.select({ id: stockCounts.id }).from(stockCounts).where(eq(stockCounts.id, id));
      return res.status(exists ? 409 : 404).json({ message: exists ? 'This count was already applied' : 'Count not found' });
    }
    res.json({ message: `Stock adjusted for ${outcome.adjusted} item${outcome.adjusted === 1 ? '' : 's'}`, adjusted: outcome.adjusted });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};
