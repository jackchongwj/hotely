// Integration tests: they start the real server against DATABASE_URL (use a
// development database) and remove what they create.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import { eq, inArray, like } from 'drizzle-orm';

const root = fileURLToPath(new URL('..', import.meta.url));
dotenv.config({ path: `${root}.env` });

const { getDb, closeDb } = await import('../db/client.js');
const { users, maintenanceTickets } = await import('../db/schema.js');

const PORT = 5098;
const base = `http://localhost:${PORT}`;
const uploadName = 'test-document.pdf';
const uploadPath = `${root}uploads/${uploadName}`;
const newEmail = 'register-test@example.com';
const title = 'api-test ticket';
let server;
let admin;
let staff;

const cookie = (user) =>
  `accessToken=${jwt.sign({ id: user.id, email: user.email }, process.env.JWT_SECRET, { expiresIn: '5m' })}`;

const post = (path, body, user) =>
  fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(user && { Cookie: cookie(user) }) },
    body: JSON.stringify(body),
  });

const account = { fname: 'Test', lname: 'Account', email: newEmail, password: 'Password@123' };

const startServer = async (port) => {
  const child = spawn('node', ['index.js'], { cwd: root, env: { ...process.env, PORT: String(port) } });
  child.stderr.resume();
  await new Promise((resolve, reject) => {
    child.on('exit', (code) => reject(new Error(`server exited with ${code}`)));
    child.stdout.on('data', (chunk) => String(chunk).includes('Server started') && resolve());
  });
  return child;
};

const stopServer = async (child) => {
  if (child.exitCode !== null) return;
  child.kill();
  await once(child, 'exit');
};

before(async () => {
  const all = await getDb().select().from(users);
  admin = all.find((u) => u.role === 'Administrator');
  staff = all.find((u) => u.role === 'User');
  mkdirSync(`${root}uploads`, { recursive: true });
  writeFileSync(uploadPath, 'test');

  server = await startServer(PORT);
});

after(async () => {
  await stopServer(server);
  rmSync(uploadPath, { force: true });
  await getDb().delete(users).where(inArray(users.email, [newEmail]));
  await getDb().delete(maintenanceTickets).where(like(maintenanceTickets.title, `${title}%`));
  await closeDb();
});

test('register rejects a visitor who is not signed in', async () => {
  const res = await post('/auth/register', account);
  assert.equal(res.status, 401);
  assert.equal((await getDb().select().from(users).where(eq(users.email, newEmail))).length, 0);
});

test('register rejects a signed-in staff account', async () => {
  const res = await post('/auth/register', account, staff);
  assert.equal(res.status, 403);
});

test('register lets an administrator create an account', async () => {
  await getDb().delete(users).where(eq(users.email, newEmail));
  const res = await post('/auth/register', account, admin);
  assert.equal(res.status, 201);
});

test('registering an email that already exists is refused without crashing the server', async () => {
  const res = await post('/auth/register', { ...account, email: admin.email }, admin);
  assert.equal(res.status, 422);
  assert.equal((await fetch(`${base}/health`)).status, 200);
});

test('uploaded documents are not served to visitors', async () => {
  const res = await fetch(`${base}/uploads/${uploadName}`);
  assert.equal(res.status, 401);
});

test('uploaded documents are served to signed-in staff', async () => {
  const res = await fetch(`${base}/uploads/${uploadName}`, { headers: { Cookie: cookie(staff) } });
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'test');
});

test('two server instances never issue the same ticket number', async () => {
  const second = await startServer(PORT - 1);
  try {
    const numbers = [];
    for (const [i, port] of [PORT, PORT - 1, PORT].entries()) {
      const res = await fetch(`http://localhost:${port}/api/maintenance`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie(staff) },
        body: JSON.stringify({ title: `${title} ${i}` }),
      });
      assert.equal(res.status, 201);
      numbers.push((await res.json()).ticket.ticketNumber);
    }
    assert.equal(new Set(numbers).size, 3);
  } finally {
    await stopServer(second);
  }
});
