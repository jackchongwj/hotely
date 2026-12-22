import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import { eq, like, sql } from 'drizzle-orm';
import { startServer, stopServer } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const { users, messages } = await import('../db/schema.js');

// The server has no socket client of its own; borrow the one the web client ships with.
const clientPackage = fileURLToPath(new URL('../../client/package.json', import.meta.url));
let io;
try { ({ io } = createRequire(clientPackage)('socket.io-client')); } catch { /* client dependencies not installed */ }

const PORT = 5099;
let server, db, jack, maya, channel;
const MARK = 'chat-test message';

const connect = (user) => new Promise((resolve, reject) => {
  const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, process.env.JWT_SECRET, { expiresIn: '2m' });
  const socket = io(`http://localhost:${PORT}`, { extraHeaders: { cookie: `accessToken=${token}` }, transports: ['websocket'] });
  const unread = new Promise((res) => socket.on('chat:unread', res));
  socket.on('connect', () => resolve({ socket, unread }));
  socket.on('connect_error', reject);
});
const within = (promise, ms = 4000) =>
  Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('timed out waiting for the server')), ms))]);

before(async () => {
  if (!io) return;
  db = getDb();
  [jack] = await db.select().from(users).where(eq(users.email, 'jack@hotely.com'));
  [maya] = await db.select().from(users).where(eq(users.email, 'maya@hotely.com'));
  channel = `dm_${[jack.id, maya.id].sort().join('_')}`;
  server = await startServer(PORT);
});

after(async () => {
  if (!io) return;
  await db.delete(messages).where(like(messages.content, `${MARK}%`));
  await db.execute(sql`delete from chat_reads where channel = ${channel}`).catch(() => {});
  await stopServer(server);
  await closeDb();
});

test('messages waiting at sign-in are reported as unread per conversation', { skip: !io && 'client socket library not installed' }, async () => {
  await db.insert(messages).values([
    { fromId: maya.id, channel, content: `${MARK} 1` },
    { fromId: maya.id, channel, content: `${MARK} 2` },
  ]);
  const { socket, unread } = await connect(jack);
  const counts = (await within(unread)).counts;
  socket.close();
  assert.equal(counts[channel], 2);
});

test('your own messages are never unread for you', { skip: !io && 'client socket library not installed' }, async () => {
  const { socket, unread } = await connect(maya);
  const counts = (await within(unread)).counts;
  socket.close();
  assert.equal(counts[channel] ?? 0, 0);
});

test('reading a conversation clears it, and it stays cleared on the next sign-in', { skip: !io && 'client socket library not installed' }, async () => {
  const first = await connect(jack);
  await within(first.unread);
  first.socket.emit('chat:read', { channel });
  await new Promise((r) => setTimeout(r, 500));
  first.socket.close();

  const second = await connect(jack);
  const counts = (await within(second.unread)).counts;
  second.socket.close();
  assert.equal(counts[channel] ?? 0, 0);
});

test('a message that arrives after reading is unread again', { skip: !io && 'client socket library not installed' }, async () => {
  await new Promise((r) => setTimeout(r, 50));
  await db.insert(messages).values({ fromId: maya.id, channel, content: `${MARK} 3` });
  const { socket, unread } = await connect(jack);
  const counts = (await within(unread)).counts;
  socket.close();
  assert.equal(counts[channel], 1);
});

test('a conversation you are not part of cannot be marked read', { skip: !io && 'client socket library not installed' }, async () => {
  const { socket, unread } = await connect(jack);
  await within(unread);
  const other = `dm_${[maya.id, maya.id].join('_')}`;
  socket.emit('chat:read', { channel: other });
  await new Promise((r) => setTimeout(r, 300));
  socket.close();
  const rows = await db.execute(sql`select count(*)::int as n from chat_reads where channel = ${other}`);
  assert.equal(rows[0].n, 0);
});
