// Every /api route is limited per signed-in person, heavy routes more tightly, and the sign-in limit
// follows real client addresses only when the server is told it sits behind a proxy.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { eq } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');

const startedAt = new Date();
const direct = 5102, behindProxy = 5103, plain = 5104;
let servers = [], admin, staff;

const cookieFor = (user) => `accessToken=${jwt.sign({ id: user.id, email: user.email }, process.env.JWT_SECRET, { expiresIn: '5m' })}`;
const call = (port, path, init = {}) => fetch(`http://localhost:${port}${path}`, init);
const statuses = async (n, make) => { const out = []; for (let i = 0; i < n; i++) out.push((await make(i)).status); return out; };

before(async () => {
  const db = getDb();
  [admin] = await db.select().from(s.users).where(eq(s.users.role, 'Administrator'));
  [staff] = await db.select().from(s.users).where(eq(s.users.email, 'maya@hotely.com'));
  servers = await Promise.all([
    startServer(direct, { API_RATE_LIMIT_MAX: '5', HEAVY_RATE_LIMIT_MAX: '2' }),
    startServer(behindProxy, { TRUST_PROXY: '1' }),
    startServer(plain, { TRUST_PROXY: '' }),
  ]);
});

after(async () => {
  await Promise.all(servers.map(stopServer));
  await new Promise((resolve) => setTimeout(resolve, 300));
  await forgetAnonymousLogs(getDb(), startedAt);
  await closeDb();
});

test('an /api route answers 429 with a message once a person goes over their allowance', async () => {
  const get = () => call(direct, '/api/staff', { headers: { Cookie: cookieFor(admin) } });
  assert.deepEqual(await statuses(5, get), [200, 200, 200, 200, 200]);
  const over = await get();
  assert.equal(over.status, 429);
  assert.match((await over.json()).message, /too many requests/i);
  assert.ok(over.headers.get('retry-after'), 'says when to try again');
});

test('the allowance is per person, not shared by the whole hotel', async () => {
  const res = await call(direct, '/api/staff', { headers: { Cookie: cookieFor(staff) } });
  assert.equal(res.status, 200);
});

test('a forged token does not get its own allowance', async () => {
  const forged = `accessToken=${jwt.sign({ id: admin.id, email: admin.email }, 'not-the-secret')}`;
  const results = await statuses(7, () => call(direct, '/api/staff', { headers: { Cookie: forged } }));
  assert.ok(results.includes(429), 'unverifiable tokens share the address-based allowance');
  assert.ok(!results.includes(200), 'and are refused anyway');
});

test('the health check is never limited', async () => {
  assert.deepEqual(await statuses(8, () => call(direct, '/health')), Array(8).fill(200));
});

test('exports are held to a tighter limit than ordinary reads', async () => {
  const exp = () => call(direct, '/api/export/guests', { headers: { Cookie: cookieFor(staff) } });
  const results = await statuses(3, exp);
  assert.deepEqual(results.slice(0, 2), [200, 200]);
  assert.equal(results[2], 429);
});

test('sign-in attempts are counted per real address when behind a trusted proxy', async () => {
  const attempt = (i) => call(behindProxy, '/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `203.0.113.${i + 1}` }, body: '{}',
  });
  const results = await statuses(12, attempt);
  assert.ok(!results.includes(429), 'twelve different visitors are twelve different allowances');
});

test('without a trusted proxy the forwarded address is ignored, so it cannot be used to dodge the limit', async () => {
  const attempt = (i) => call(plain, '/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `198.51.100.${i + 1}` }, body: '{}',
  });
  const results = await statuses(12, attempt);
  assert.equal(results.filter((x) => x === 429).length, 2, 'the 11th and 12th attempts are refused');
});
