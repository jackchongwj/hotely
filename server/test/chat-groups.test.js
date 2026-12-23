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
const skip = !io && 'client socket library not installed';

const PORT = 5100;
const NAME = 'Group test team';
let server, db, jack, maya, raj, groupId;
const opened = [];

const connect = async (user) => {
  const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, process.env.JWT_SECRET, { expiresIn: '2m' });
  const socket = io(`http://localhost:${PORT}`, { extraHeaders: { cookie: `accessToken=${token}` }, transports: ['websocket'] });
  opened.push(socket);
  const first = (event) => new Promise((res) => socket.once(event, res));
  const groups = first('chat:groups');
  const unread = first('chat:unread');
  await new Promise((res, rej) => { socket.on('connect', res); socket.on('connect_error', rej); });
  return { socket, groups, unread };
};
const within = (promise, ms = 4000) =>
  Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('timed out waiting for the server')), ms))]);
const ask = (socket, event, payload) => within(new Promise((res) => socket.emit(event, payload, res)));
const nextEvent = (socket, event) => within(new Promise((res) => socket.once(event, res)));
const quiet = (ms = 400) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  if (!io) return;
  db = getDb();
  const find = async (email) => (await db.select().from(users).where(eq(users.email, email)))[0];
  [jack, maya, raj] = await Promise.all([find('jack@hotely.com'), find('maya@hotely.com'), find('raj@hotely.com')]);
  server = await startServer(PORT);
});

after(async () => {
  if (!io) return;
  opened.forEach((s) => s.close());
  await db.delete(messages).where(like(messages.channel, 'grp_%')).catch(() => {});
  await db.execute(sql`delete from chat_groups where name = ${NAME} or name = ${NAME + ' renamed'}`).catch(() => {});
  await stopServer(server);
  await closeDb();
});

test('a staff member creates a named group and every member is told', { skip }, async () => {
  const creator = await connect(jack);
  const member = await connect(maya);
  const outsider = await connect(raj);
  await within(creator.groups); await within(member.groups); await within(outsider.groups);

  const told = nextEvent(member.socket, 'chat:groups');
  const res = await ask(creator.socket, 'chat:group:create', { name: `  ${NAME}  `, memberIds: [maya.id] });
  assert.equal(res.ok, true);
  groupId = res.group._id;
  assert.equal(res.group.name, NAME, 'the name is trimmed');
  assert.equal(res.group.createdBy, jack.id);
  assert.deepEqual(res.group.members.map((m) => m._id).sort(), [jack.id, maya.id].sort());

  const list = (await told).groups;
  assert.ok(list.some((g) => g._id === groupId), 'the invited member sees the new group');

  let outsiderHeard = false;
  outsider.socket.once('chat:groups', () => { outsiderHeard = true; });
  await quiet();
  assert.equal(outsiderHeard, false, 'someone who is not in the group is not told');
});

test('a group needs a name and at least one other member', { skip }, async () => {
  const { socket, groups } = await connect(jack);
  await within(groups);
  assert.equal((await ask(socket, 'chat:group:create', { name: '   ', memberIds: [maya.id] })).ok, false);
  assert.equal((await ask(socket, 'chat:group:create', { name: 'Solo', memberIds: [] })).ok, false);
  assert.equal((await ask(socket, 'chat:group:create', { name: 'Solo', memberIds: [jack.id] })).ok, false);
  assert.equal((await ask(socket, 'chat:group:create', { name: 'x'.repeat(41), memberIds: [maya.id] })).ok, false);
  assert.equal((await ask(socket, 'chat:group:create', { name: 'Ghosts', memberIds: ['00000000-0000-4000-8000-000000000000'] })).ok, false);
});

test('members chat in the group and outsiders can neither read nor write', { skip }, async () => {
  const member = await connect(maya);
  const outsider = await connect(raj);
  await within(member.groups); await within(outsider.groups);
  const channel = `grp_${groupId}`;

  const heard = nextEvent(member.socket, 'chat:message');
  const sender = await connect(jack);
  sender.socket.emit('chat:send', { channel, content: 'group-test hello' });
  assert.equal((await heard).content, 'group-test hello');

  let leaked = false;
  outsider.socket.on('chat:message', () => { leaked = true; });
  outsider.socket.on('chat:history', () => { leaked = true; });
  outsider.socket.emit('chat:history', { channel });
  outsider.socket.emit('chat:send', { channel, content: 'group-test intruder' });
  await quiet(600);
  assert.equal(leaked, false);
  const rows = await db.select().from(messages).where(eq(messages.content, 'group-test intruder'));
  assert.equal(rows.length, 0);
  await db.delete(messages).where(like(messages.content, 'group-test%'));
});

test('group messages count as unread for members who have not read them', { skip }, async () => {
  const channel = `grp_${groupId}`;
  await db.insert(messages).values({ fromId: jack.id, channel, content: 'group-test unread' });
  const { socket, unread } = await connect(maya);
  const counts = (await within(unread)).counts;
  assert.equal(counts[channel], 1);
  socket.emit('chat:read', { channel });
  await quiet();
  const again = await connect(maya);
  assert.equal((await within(again.unread)).counts[channel] ?? 0, 0);
  const outsider = await connect(raj);
  assert.equal((await within(outsider.unread)).counts[channel] ?? 0, 0, 'outsiders never see it');
  await db.delete(messages).where(like(messages.content, 'group-test%'));
});

test('only the creator can rename a group or change who is in it', { skip }, async () => {
  const creator = await connect(jack);
  const member = await connect(maya);
  await within(creator.groups); await within(member.groups);

  assert.equal((await ask(member.socket, 'chat:group:update', { groupId, name: 'Hijacked' })).ok, false);
  assert.equal((await ask(member.socket, 'chat:group:update', { groupId, addIds: [raj.id] })).ok, false);

  const told = nextEvent(member.socket, 'chat:groups');
  const res = await ask(creator.socket, 'chat:group:update', { groupId, name: `${NAME} renamed`, addIds: [raj.id] });
  assert.equal(res.ok, true);
  assert.equal(res.group.name, `${NAME} renamed`);
  assert.equal(res.group.members.length, 3);
  assert.equal((await told).groups.find((g) => g._id === groupId).name, `${NAME} renamed`);

  const removed = await ask(creator.socket, 'chat:group:update', { groupId, removeIds: [raj.id] });
  assert.equal(removed.group.members.length, 2);
  const stillIn = removed.group.members.some((m) => m._id === jack.id);
  assert.equal(stillIn, true, 'the creator cannot be removed from their own group');
});

test('a member can leave, and an empty group is deleted', { skip }, async () => {
  const creator = await connect(jack);
  const member = await connect(maya);
  await within(creator.groups); await within(member.groups);

  const left = await ask(member.socket, 'chat:group:leave', { groupId });
  assert.equal(left.ok, true);
  const afterLeave = await connect(maya);
  assert.equal((await within(afterLeave.groups)).groups.some((g) => g._id === groupId), false);

  const last = await ask(creator.socket, 'chat:group:leave', { groupId });
  assert.equal(last.ok, true);
  const gone = await db.execute(sql`select count(*)::int as n from chat_groups where id = ${groupId}`);
  assert.equal(gone[0].n, 0);
});
