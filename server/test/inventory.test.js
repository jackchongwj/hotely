// Stock movements, stock counts and the discrepancies between them.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import { eq, like } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');

const PORT = 5093;
const base = `http://localhost:${PORT}`;
const staffEmail = 'inventory-test@example.com';
const surname = 'Inventorytest';
const code = 'TST-INV-1';
const startedAt = new Date();
let server, db, admin, staff, item;

const as = (user) => `accessToken=${jwt.sign({ id: user.id, email: user.email }, process.env.JWT_SECRET, { expiresIn: '5m' })}`;
const call = async (user, method, path, body) => {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(user && { Cookie: as(user) }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const stock = async () => (await db.select().from(s.inventory).where(eq(s.inventory.id, item.id)))[0].amount;

const clean = async () => {
  const [oldItem] = await db.select().from(s.inventory).where(eq(s.inventory.code, code));
  if (oldItem) {
    await db.delete(s.stockCountLines).where(eq(s.stockCountLines.inventoryId, oldItem.id));
    await db.delete(s.inventory).where(eq(s.inventory.id, oldItem.id)); // movements cascade
  }
  await db.delete(s.stockCounts).where(like(s.stockCounts.note, `%${surname}%`));
  const [u] = await db.select().from(s.users).where(eq(s.users.email, staffEmail));
  if (u) {
    await db.delete(s.activityLogs).where(eq(s.activityLogs.userId, u.id));
    await db.delete(s.notifications).where(eq(s.notifications.userId, u.id));
    await db.delete(s.refreshTokens).where(eq(s.refreshTokens.userId, u.id));
    await db.delete(s.users).where(eq(s.users.id, u.id));
  }
};

before(async () => {
  db = getDb();
  await clean();
  [admin] = await db.select().from(s.users).where(eq(s.users.role, 'Administrator'));
  [staff] = await db.insert(s.users).values({ fname: 'Test', lname: surname, email: staffEmail, role: 'User', password: await bcrypt.hash('Password@123', 10) }).returning();
  server = await startServer(PORT);
});

after(async () => {
  if (server) await stopServer(server);
  await new Promise((resolve) => setTimeout(resolve, 500));
  await clean();
  await forgetAnonymousLogs(getDb(), startedAt);
  await closeDb();
});

const freshItem = async (amount = 50) => {
  await clean();
  [staff] = await db.insert(s.users).values({ fname: 'Test', lname: surname, email: staffEmail, role: 'User', password: await bcrypt.hash('Password@123', 10) }).returning();
  [item] = await db.insert(s.inventory).values({ code, name: 'Test towel', description: 'Test', type: 'Linens', amount, price: 4 }).returning();
};

describe('stock movements', () => {
  test('using stock lowers the amount and is logged with who did it', async () => {
    await freshItem(50);
    const res = await call(staff, 'POST', `/api/inventory/${item.id}/movement`, { kind: 'used', quantity: 8, reason: 'Room 101 turnover' });
    assert.equal(res.status, 201);
    assert.equal(await stock(), 42);
    const [row] = await db.select().from(s.inventoryMovements).where(eq(s.inventoryMovements.inventoryId, item.id));
    assert.equal(row.quantity, -8);
    assert.equal(row.balanceAfter, 42);
    assert.equal(row.userId, staff.id);
  });

  test('receiving stock raises the amount', async () => {
    assert.equal((await call(staff, 'POST', `/api/inventory/${item.id}/movement`, { kind: 'received', quantity: 20 })).status, 201);
    assert.equal(await stock(), 62);
  });

  test('using more than is in stock is refused and nothing changes', async () => {
    const res = await call(staff, 'POST', `/api/inventory/${item.id}/movement`, { kind: 'used', quantity: 999 });
    assert.equal(res.status, 409);
    assert.equal(await stock(), 62);
  });

  test('editing the amount directly leaves an adjustment in the history', async () => {
    const res = await call(staff, 'PUT', `/api/inventory/${item.id}`, { amount: 60 });
    assert.equal(res.status, 200);
    const list = await call(staff, 'GET', `/api/inventory/${item.id}/movements`);
    const adj = list.body.movements.find((m) => m.kind === 'adjusted');
    assert.equal(adj.quantity, -2);
  });
});

describe('listing', () => {
  test('the list sorts by a chosen column on the server, across pages', async () => {
    const asc = await call(staff, 'GET', '/api/inventory?limit=200&sort=amount&dir=asc');
    const desc = await call(staff, 'GET', '/api/inventory?limit=200&sort=amount&dir=desc');
    const amounts = (r) => r.body.inventory.map((i) => i.amount);
    assert.deepEqual(amounts(asc), [...amounts(asc)].sort((a, b) => a - b));
    assert.deepEqual(amounts(desc), [...amounts(desc)].sort((a, b) => b - a));
  });

  test('an unknown sort column is ignored rather than passed to the database', async () => {
    const res = await call(staff, 'GET', '/api/inventory?sort=password;drop');
    assert.equal(res.status, 200);
  });
});

describe('stock counts', () => {
  let count;

  test('a count records the variance and leaves the stock alone', async () => {
    const res = await call(staff, 'POST', '/api/inventory/counts', { note: `${surname} monthly`, lines: [{ inventoryId: item.id, counted: 55 }] });
    assert.equal(res.status, 201);
    count = res.body.count;
    assert.equal(await stock(), 60);
    const detail = await call(staff, 'GET', `/api/inventory/counts/${count._id}`);
    const [line] = detail.body.lines;
    assert.equal(line.expected, 60);
    assert.equal(line.counted, 55);
    assert.equal(line.variance, -5);
    assert.equal(line.varianceValue, -20);
  });

  test('the count list summarises items short and the value lost', async () => {
    const list = await call(staff, 'GET', '/api/inventory/counts');
    const mine = list.body.counts.find((c) => c._id === count._id);
    assert.equal(mine.itemsCounted, 1);
    assert.equal(mine.itemsWithVariance, 1);
    assert.equal(mine.netValue, -20);
    assert.equal(mine.status, 'open');
  });

  test('a negative or missing counted quantity is refused', async () => {
    const res = await call(staff, 'POST', '/api/inventory/counts', { lines: [{ inventoryId: item.id, counted: -1 }] });
    assert.equal(res.status, 422);
  });

  test('staff cannot apply a count', async () => {
    assert.equal((await call(staff, 'POST', `/api/inventory/counts/${count._id}/apply`)).status, 403);
    assert.equal(await stock(), 60);
  });

  test('an administrator applies it: stock follows the count and the history shows why', async () => {
    const res = await call(admin, 'POST', `/api/inventory/counts/${count._id}/apply`);
    assert.equal(res.status, 200);
    assert.equal(await stock(), 55);
    const list = await call(admin, 'GET', `/api/inventory/${item.id}/movements`);
    assert.ok(list.body.movements.some((m) => m.kind === 'count' && m.quantity === -5));
  });

  test('applying the same count twice is refused', async () => {
    assert.equal((await call(admin, 'POST', `/api/inventory/counts/${count._id}/apply`)).status, 409);
    assert.equal(await stock(), 55);
  });
});
