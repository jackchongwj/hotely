import jwt from 'jsonwebtoken';
import { and, asc, desc, eq, gt, inArray, ne, sql } from 'drizzle-orm';
import { getDb } from './db/client.js';
import { users, messages, notifications, chatReads, chatGroups, chatGroupMembers } from './db/schema.js';
import { toClient } from './utils/serialize.js';
import { createThrottle } from './utils/throttle.js';

const db = getDb();

const parseAccessToken = (cookieStr) => {
  if (!cookieStr) return null;
  const match = cookieStr.match(/accessToken=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : null;
};

// userId → Set<socketId>
const onlineUsers = new Map();
// userId → { _id, fname, lname, role }
const userInfo = new Map();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GROUP_NAME_MAX = 40;
export const MESSAGE_MAX = 500;

// Per person, across all their open tabs.
const eventThrottle = createThrottle({ limit: 100, windowMs: 10_000 });   // any socket event
const messageThrottle = createThrottle({ limit: 20, windowMs: 10_000 });  // chat messages
const groupThrottle = createThrottle({ limit: 20, windowMs: 60_000 });    // creating, editing or leaving groups
const waitText = (ms) => `${Math.max(1, Math.ceil(ms / 1000))} second${Math.ceil(ms / 1000) === 1 ? '' : 's'}`;

const groupIdOf = (channel) => (typeof channel === 'string' && channel.startsWith('grp_') && UUID.test(channel.slice(4)) ? channel.slice(4) : null);

const memberIdsOf = async (groupId) =>
  (await db.select({ id: chatGroupMembers.userId }).from(chatGroupMembers).where(eq(chatGroupMembers.groupId, groupId))).map((r) => r.id);

// Groups a person belongs to, each with its members.
const groupsFor = async (userId) => {
  const mine = await db.select({ id: chatGroups.id, name: chatGroups.name, createdBy: chatGroups.createdById })
    .from(chatGroups)
    .innerJoin(chatGroupMembers, eq(chatGroupMembers.groupId, chatGroups.id))
    .where(eq(chatGroupMembers.userId, userId))
    .orderBy(asc(chatGroups.name));
  if (!mine.length) return [];
  const people = await db.select({ groupId: chatGroupMembers.groupId, id: users.id, fname: users.fname, lname: users.lname })
    .from(chatGroupMembers)
    .innerJoin(users, eq(users.id, chatGroupMembers.userId))
    .where(inArray(chatGroupMembers.groupId, mine.map((g) => g.id)))
    .orderBy(asc(chatGroupMembers.joinedAt));
  return mine.map((g) => ({
    _id: g.id, name: g.name, createdBy: g.createdBy,
    members: people.filter((p) => p.groupId === g.id).map((p) => ({ _id: p.id, fname: p.fname, lname: p.lname })),
  }));
};

export const initSocket = (io) => {
  const pushGroups = async (userIds) => {
    for (const id of new Set(userIds)) io.to(id).emit('chat:groups', { groups: await groupsFor(id) });
  };

  io.use(async (socket, next) => {
    const token = parseAccessToken(socket.handshake.headers.cookie);
    if (!token) return next(new Error('Authentication required'));
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const [user] = await db.select().from(users).where(eq(users.id, decoded.id));
      if (!user) return next(new Error('User not found'));
      socket.user = { _id: user.id, fname: user.fname, lname: user.lname, role: user.role };
      next();
    } catch {
      next(new Error('Invalid token'));
    }
  });

  const broadcastOnline = () => {
    const list = [...userInfo.values()];
    io.emit('users:online', list);
  };

  io.on('connection', async (socket) => {
    const { _id, fname, lname, role } = socket.user;

    // Stop a runaway or hostile client from keeping the database busy.
    socket.use((_packet, next) => (eventThrottle.take(_id).ok ? next() : next(new Error('Too many requests'))));

    // Handlers get an object whatever a client sends, and an error in one is logged instead of crashing the server.
    const on = (event, handler) => socket.on(event, async (payload, ack) => {
      try {
        await handler(payload && typeof payload === 'object' ? payload : {}, typeof ack === 'function' ? ack : undefined);
      } catch (err) {
        console.error(`Socket event ${event} failed:`, err.message);
      }
    });

    // Join personal room and the all-channel room
    socket.join(_id);
    socket.join('all');

    // Track presence
    if (!onlineUsers.has(_id)) onlineUsers.set(_id, new Set());
    onlineUsers.get(_id).add(socket.id);
    userInfo.set(_id, { _id, fname, lname, role });
    broadcastOnline();

    // ── Chat ──────────────────────────────────────────────────────────────────

    const canUse = async (channel) => {
      if (channel === 'all') return true;
      if (typeof channel !== 'string') return false;
      if (channel.startsWith('dm_')) return channel.replace('dm_', '').split('_').includes(_id);
      const groupId = groupIdOf(channel);
      return !!groupId && (await memberIdsOf(groupId)).includes(_id);
    };

    on('chat:read', async ({ channel } = {}) => {
      if (!(await canUse(channel))) return;
      try {
        await db.insert(chatReads).values({ userId: _id, channel, lastReadAt: new Date() })
          .onConflictDoUpdate({ target: [chatReads.userId, chatReads.channel], set: { lastReadAt: new Date() } });
      } catch (err) {
        console.error('Could not save chat read state:', err.message);
      }
    });

    on('chat:join', async ({ channel } = {}) => {
      if (channel === 'all' || !(await canUse(channel))) return;
      socket.join(channel);
    });

    on('chat:send', async ({ channel, content }) => {
      if (typeof content !== 'string' || !content.trim()) return;
      if (content.trim().length > MESSAGE_MAX) {
        return socket.emit('chat:error', { message: `Messages can be up to ${MESSAGE_MAX} characters.` });
      }
      const turn = messageThrottle.take(_id);
      if (!turn.ok) {
        return socket.emit('chat:error', { message: `You are sending messages too quickly. Try again in ${waitText(turn.retryAfterMs)}.` });
      }
      if (!(await canUse(channel))) return;
      const [msg] = await db.insert(messages).values({ fromId: _id, channel, content: content.trim() }).returning();
      const populated = { ...msg, from: { _id, fname, lname } };
      // A DM also goes to each participant's personal room, so the other person is told
      // about it even before they have opened the conversation.
      const groupId = groupIdOf(channel);
      const rooms = channel === 'all' ? [channel]
        : groupId ? [channel, ...(await memberIdsOf(groupId))]
        : [channel, ...channel.replace('dm_', '').split('_')];
      io.to(rooms).emit('chat:message', toClient(populated));
    });

    on('chat:history', async ({ channel }) => {
      if (!(await canUse(channel))) return;
      if (channel !== 'all') socket.join(channel);
      const rows = await db.select({
        id: messages.id, channel: messages.channel, content: messages.content, createdAt: messages.createdAt, updatedAt: messages.updatedAt,
        from: { id: users.id, fname: users.fname, lname: users.lname },
      }).from(messages)
        .leftJoin(users, eq(messages.fromId, users.id))
        .where(eq(messages.channel, channel))
        .orderBy(desc(messages.createdAt))
        .limit(50);
      socket.emit('chat:history', { channel, messages: toClient(rows.reverse()) });
    });

    // ── Chat groups ───────────────────────────────────────────────────────────

    const reply = (ack, body) => { if (typeof ack === 'function') ack(body); };
    const fail = (ack, error) => reply(ack, { ok: false, error });
    const cleanName = (name) => (typeof name === 'string' ? name.trim() : '');
    const validIds = (ids) => [...new Set(Array.isArray(ids) ? ids.filter((i) => typeof i === 'string' && UUID.test(i)) : [])];
    const existingUsers = async (ids) => ids.length ? (await db.select({ id: users.id }).from(users).where(inArray(users.id, ids))).map((u) => u.id) : [];
    const groupOf = async (groupId) => (await groupsFor(_id)).find((g) => g._id === groupId);
    const groupTurn = (ack) => {
      const turn = groupThrottle.take(_id);
      if (!turn.ok) fail(ack, `Too many group changes. Wait ${waitText(turn.retryAfterMs)} and try again.`);
      return turn.ok;
    };

    on('chat:group:create', async ({ name, memberIds }, ack) => {
      if (!groupTurn(ack)) return;
      try {
        const title = cleanName(name);
        if (!title) return fail(ack, 'Give the group a name.');
        if (title.length > GROUP_NAME_MAX) return fail(ack, `Keep the name to ${GROUP_NAME_MAX} characters.`);
        const wanted = validIds(memberIds).filter((id) => id !== _id);
        if (!wanted.length) return fail(ack, 'Pick at least one other person.');
        const found = await existingUsers(wanted);
        if (found.length !== wanted.length) return fail(ack, 'Someone you picked no longer exists.');
        const [group] = await db.insert(chatGroups).values({ name: title, createdById: _id }).returning();
        await db.insert(chatGroupMembers).values([_id, ...found].map((userId) => ({ groupId: group.id, userId })));
        await pushGroups([_id, ...found]);
        reply(ack, { ok: true, group: await groupOf(group.id) });
      } catch (err) {
        console.error('Could not create chat group:', err.message);
        fail(ack, 'Could not create the group.');
      }
    });

    on('chat:group:update', async ({ groupId, name, addIds, removeIds }, ack) => {
      if (!groupTurn(ack)) return;
      try {
        if (!UUID.test(groupId ?? '')) return fail(ack, 'Group not found.');
        const [group] = await db.select().from(chatGroups).where(eq(chatGroups.id, groupId));
        const before = group ? await memberIdsOf(groupId) : [];
        if (!group || !before.includes(_id)) return fail(ack, 'Group not found.');
        if (group.createdById !== _id) return fail(ack, 'Only the person who made the group can change it.');

        if (name !== undefined) {
          const title = cleanName(name);
          if (!title || title.length > GROUP_NAME_MAX) return fail(ack, `Name the group in 1-${GROUP_NAME_MAX} characters.`);
          await db.update(chatGroups).set({ name: title }).where(eq(chatGroups.id, groupId));
        }
        const add = validIds(addIds).filter((id) => !before.includes(id));
        if (add.length) {
          if ((await existingUsers(add)).length !== add.length) return fail(ack, 'Someone you picked no longer exists.');
          await db.insert(chatGroupMembers).values(add.map((userId) => ({ groupId, userId })));
        }
        const remove = validIds(removeIds).filter((id) => id !== _id && before.includes(id));
        if (remove.length) {
          await db.delete(chatGroupMembers).where(and(eq(chatGroupMembers.groupId, groupId), inArray(chatGroupMembers.userId, remove)));
        }
        await pushGroups([...before, ...add]);
        reply(ack, { ok: true, group: await groupOf(groupId) });
      } catch (err) {
        console.error('Could not update chat group:', err.message);
        fail(ack, 'Could not update the group.');
      }
    });

    on('chat:group:leave', async ({ groupId }, ack) => {
      if (!groupTurn(ack)) return;
      try {
        if (!UUID.test(groupId ?? '')) return fail(ack, 'Group not found.');
        const before = await memberIdsOf(groupId);
        if (!before.includes(_id)) return fail(ack, 'Group not found.');
        await db.delete(chatGroupMembers).where(and(eq(chatGroupMembers.groupId, groupId), eq(chatGroupMembers.userId, _id)));
        const rest = before.filter((id) => id !== _id);
        if (!rest.length) {
          const channel = `grp_${groupId}`;
          await db.delete(messages).where(eq(messages.channel, channel));
          await db.delete(chatReads).where(eq(chatReads.channel, channel));
          await db.delete(chatGroups).where(eq(chatGroups.id, groupId));
        } else {
          // Someone has to be able to manage the group: hand it to whoever has been in it longest.
          const [group] = await db.select().from(chatGroups).where(eq(chatGroups.id, groupId));
          if (group?.createdById === _id) {
            const [next] = await db.select({ id: chatGroupMembers.userId }).from(chatGroupMembers)
              .where(eq(chatGroupMembers.groupId, groupId)).orderBy(asc(chatGroupMembers.joinedAt)).limit(1);
            await db.update(chatGroups).set({ createdById: next.id }).where(eq(chatGroups.id, groupId));
          }
        }
        await pushGroups(before);
        reply(ack, { ok: true });
      } catch (err) {
        console.error('Could not leave chat group:', err.message);
        fail(ack, 'Could not leave the group.');
      }
    });

    // ── Notifications ─────────────────────────────────────────────────────────

    on('notification:read', async ({ id }) => {
      await db.update(notifications).set({ read: true }).where(and(eq(notifications.id, id), eq(notifications.userId, _id)));
    });

    on('notification:read-all', async () => {
      await db.update(notifications).set({ read: true }).where(and(eq(notifications.userId, _id), eq(notifications.read, false)));
    });

    // ── Disconnect ────────────────────────────────────────────────────────────

    // Everything that needs the database on sign-in runs last, so the handlers above are already
    // listening by the time the client can send anything.
    const sendStartupState = async () => {
      // Send last 50 unread notifications on connect
      const recentNotifications = await db.select().from(notifications)
        .where(eq(notifications.userId, _id)).orderBy(desc(notifications.createdAt)).limit(50);
      socket.emit('notification:history', toClient(recentNotifications.reverse()));

      try {
        socket.emit('chat:groups', { groups: await groupsFor(_id) });
      } catch (err) {
        console.error('Could not load chat groups:', err.message);
        socket.emit('chat:groups', { groups: [] });
      }

      // Unread per conversation: messages from other people newer than the last time this person read it
      // (or, for a conversation never opened, newer than their account).
      try {
        const [me] = await db.select({ createdAt: users.createdAt }).from(users).where(eq(users.id, _id));
        const since = (me?.createdAt ?? new Date(0)).toISOString();
        const unread = await db.select({ channel: messages.channel, n: sql`count(*)::int` })
          .from(messages)
          .leftJoin(chatReads, and(eq(chatReads.userId, _id), eq(chatReads.channel, messages.channel)))
          .where(and(
            ne(messages.fromId, _id),
            sql`(${messages.channel} = 'all' or ${messages.channel} like ${`%${_id}%`}
              or ${messages.channel} in (select 'grp_' || group_id::text from chat_group_members where user_id = ${_id}))`,
            gt(messages.createdAt, sql`coalesce(${chatReads.lastReadAt}, ${since}::timestamptz)`),
          ))
          .groupBy(messages.channel);
        socket.emit('chat:unread', { counts: Object.fromEntries(unread.map((r) => [r.channel, r.n])) });
      } catch (err) {
        console.error('Could not load unread chat counts:', err.message);
        socket.emit('chat:unread', { counts: {} });
      }
    };
    sendStartupState().catch((err) => console.error('Could not send chat state:', err.message));

    socket.on('disconnect', () => {
      const sockets = onlineUsers.get(_id);
      if (sockets) {
        sockets.delete(socket.id);
        if (sockets.size === 0) {
          onlineUsers.delete(_id);
          userInfo.delete(_id);
        }
      }
      broadcastOnline();
    });
  });
};
