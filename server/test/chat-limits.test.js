// Chat cannot be used to flood the database: messages and group changes are throttled per person,
// message length is capped on the server, and malformed input never takes the server down.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import { eq, like, sql } from 'drizzle-orm';
import { startServer, stopServer } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const { users, messages } = await import('../db/schema.js');

const clientPackage = fileURLToPath(new URL('../../client/package.json', import.meta.url));
let io;
try { ({ io } = createRequire(clientPackage)('socket.io-client')); } catch { /* client dependencies not installed */ }
const skip = !io && 'client socket library not installed';

const PORT = 5105;
const MARK = 'limit-test';
let server, db, jack, maya;
const opened = [];

const connect = async (user) => {
  const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, process.env.JWT_SECRET, { expiresIn: '2m' });
  const socket = io(`http://localhost:${PORT}`, { extraHeaders: { cookie: `accessToken=${token}` }, transports: ['websocket'] });
  opened.push(socket);
  const errors = [];
  socket.on('chat:error', (e) => errors.push(e.message));
  const ready = new Promise((res) => socket.once('chat:unread', res));
  await new Promise((res, rej) => { socket.on('connect', res); socket.on('connect_error', rej); });
  await ready;
  return { socket, errors };
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const stored = async (channel) => (await db.select().from(messages).where(like(messages.content, `${MARK}%`))).filter((m) => m.channel === channel).length;

before(async () => {
  if (!io) return;
  db = getDb();
  const find = async (email) => (await db.select().from(users).where(eq(users.email, email)))[0];
  [jack, maya] = await Promise.all([find('jack@hotely.com'), find('maya@hotely.com')]);
  await db.delete(messages).where(eq(messages.content, 'y'.repeat(500)));
  server = await startServer(PORT);
});

after(async () => {
  if (!io) return;
  opened.forEach((x) => x.close());
  await db.delete(messages).where(like(messages.content, `${MARK}%`));
  await db.execute(sql`delete from chat_groups where name like ${MARK + '%'}`);
  await stopServer(server);
  await closeDb();
});

test('a burst of messages is cut off, told why, and only the allowed ones are stored', async () => {
  const { socket, errors } = await connect(jack);
  for (let i = 0; i < 30; i++) socket.emit('chat:send', { channel: 'all', content: `${MARK} ${i}` });
  await pause(1500);
  assert.equal(await stored('all'), 20);
  assert.ok(errors.some((m) => /too quickly/i.test(m)), 'the sender is told');
});

test('the throttle is per person: someone else can still talk', async () => {
  const { socket, errors } = await connect(maya);
  socket.emit('chat:send', { channel: 'all', content: `${MARK} maya` });
  await pause(500);
  assert.equal(errors.length, 0);
  assert.equal((await db.select().from(messages).where(eq(messages.content, `${MARK} maya`))).length, 1);
});

test('messages over 500 characters are refused, and exactly 500 is fine', async () => {
  const { socket, errors } = await connect(maya);
  socket.emit('chat:send', { channel: 'all', content: `${MARK} ${'x'.repeat(500)}` });
  socket.emit('chat:send', { channel: 'all', content: 'y'.repeat(500) });
  await pause(600);
  assert.ok(errors.some((m) => /500 characters/.test(m)));
  const longOnes = await db.select().from(messages).where(like(messages.content, `${MARK} xxx%`));
  assert.equal(longOnes.length, 0);
  const exact = await db.select().from(messages).where(eq(messages.content, 'y'.repeat(500)));
  assert.equal(exact.length, 1);
  await db.delete(messages).where(eq(messages.content, 'y'.repeat(500)));
});

test('malformed payloads are ignored and do not take the server down', async () => {
  const { socket } = await connect(maya);
  for (const bad of [{ channel: 'all', content: 12345 }, { channel: 'all', content: { a: 1 } }, { channel: 42, content: 'hi' }, null, 'text']) socket.emit('chat:send', bad);
  socket.emit('chat:history', null); socket.emit('chat:read', 7); socket.emit('chat:group:create', 'nope', () => {});
  await pause(600);
  const again = await connect(jack);
  assert.ok(again.socket.connected, 'the server is still serving');
});

test('group changes are throttled', async () => {
  const { socket } = await connect(jack);
  const results = [];
  for (let i = 0; i < 24; i++) {
    results.push(await new Promise((res) => socket.emit('chat:group:create', { name: `${MARK} g${i}`, memberIds: [maya.id] }, res)));
  }
  assert.equal(results.filter((r) => r.ok).length, 20);
  assert.match(results.at(-1).error, /too many|slow down|wait/i);
});
