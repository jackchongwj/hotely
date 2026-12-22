// Every action that changes data (and exports) must leave a row in activity_logs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { desc, eq, like, or } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const { users, activityLogs, maintenanceTickets, refreshTokens, notifications } = await import('../db/schema.js');

const PORT = 5095;
const base = `http://localhost:${PORT}`;
const email = 'audit-test@example.com';
const password = 'Password@123';
const startedAt = new Date();
let server, db, staff;

const cookie = () => `accessToken=${jwt.sign({ id: staff.id, email }, process.env.JWT_SECRET, { expiresIn: '5m' })}`;
const call = (method, path, body, headers = { Cookie: cookie() }) =>
  fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
const logsFor = async (path) => {
  await new Promise((r) => setTimeout(r, 300)); // the log row is written after the response is sent
  return db.select().from(activityLogs).where(eq(activityLogs.path, path)).orderBy(desc(activityLogs.createdAt));
};

const clean = async () => {
  await db.delete(maintenanceTickets).where(like(maintenanceTickets.title, 'audit-test%'));
  await db.delete(activityLogs).where(or(like(activityLogs.description, `%${email}%`), like(activityLogs.description, '%audit-test%')));
  const [u] = await db.select().from(users).where(eq(users.email, email));
  if (u) {
    await db.delete(activityLogs).where(eq(activityLogs.userId, u.id));
    await db.delete(refreshTokens).where(eq(refreshTokens.userId, u.id));
    await db.delete(notifications).where(eq(notifications.userId, u.id));
    await db.delete(users).where(eq(users.id, u.id));
  }
};

before(async () => {
  db = getDb();
  await clean();
  [staff] = await db.insert(users).values({ fname: 'Audit', lname: 'Test', email, role: 'User', password: await bcrypt.hash(password, 10) }).returning();
  server = await startServer(PORT);
});

after(async () => {
  if (server) await stopServer(server);
  await new Promise((r) => setTimeout(r, 500));
  await clean();
  await forgetAnonymousLogs(getDb(), startedAt);
  await closeDb();
});

test('a change is logged with who, what, the route and the outcome', async () => {
  const res = await call('POST', '/api/maintenance', { title: 'audit-test ticket' });
  assert.equal(res.status, 201);
  const [row] = await logsFor('/api/maintenance');
  assert.equal(row.userId, staff.id);
  assert.equal(row.method, 'POST');
  assert.equal(row.statusCode, 201);
  assert.ok(row.action && row.description);
  assert.ok(row.ip);
});

test('a refused request is logged with its status', async () => {
  const res = await call('POST', '/api/maintenance', { title: 'audit-test refused' }, {});
  assert.equal(res.status, 401);
  const [row] = (await logsFor('/api/maintenance')).filter((l) => l.statusCode === 401);
  assert.equal(row.method, 'POST');
  assert.equal(row.userId, null);
});

test('a read is not logged, but an export is', async () => {
  await call('GET', '/api/guests');
  await call('GET', '/api/export/guests');
  assert.equal((await logsFor('/api/guests')).length, 0);
  const [row] = await logsFor('/api/export/guests');
  assert.equal(row.userId, staff.id);
  assert.equal(row.method, 'GET');
});

test('sign-in attempts are logged, failed ones without the password', async () => {
  await call('POST', '/auth/login', { email, password: 'wrong-password' }, {});
  const ok = await call('POST', '/auth/login', { email, password }, {});
  assert.equal(ok.status, 200);
  const rows = await logsFor('/auth/login');
  const failed = rows.find((r) => r.statusCode === 400);
  const worked = rows.find((r) => r.statusCode === 200);
  assert.ok(failed.description.includes(email));
  assert.ok(!JSON.stringify(rows).includes('wrong-password'));
  assert.equal(worked.userId, staff.id);
});

test('only administrators can read the activity log', async () => {
  assert.equal((await call('GET', '/api/activity-log')).status, 403);
});

test('the activity log can be filtered to failed requests', async () => {
  const [admin] = await db.select().from(users).where(eq(users.role, 'Administrator'));
  const headers = { Cookie: `accessToken=${jwt.sign({ id: admin.id, email: admin.email }, process.env.JWT_SECRET, { expiresIn: '5m' })}` };
  const res = await (await call('GET', '/api/activity-log?result=failed&limit=100', undefined, headers)).json();
  assert.ok(res.logs.length >= 1);
  assert.ok(res.logs.every((l) => l.statusCode >= 400));
  assert.ok(res.logs.every((l) => 'method' in l && 'path' in l));
});
