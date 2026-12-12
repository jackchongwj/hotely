import jwt from 'jsonwebtoken';
import { and, desc, eq } from 'drizzle-orm';
import { getDb } from './db/client.js';
import { users, messages, notifications } from './db/schema.js';
import { toClient } from './utils/serialize.js';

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

export const initSocket = (io) => {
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

    // Join personal room and the all-channel room
    socket.join(_id);
    socket.join('all');

    // Track presence
    if (!onlineUsers.has(_id)) onlineUsers.set(_id, new Set());
    onlineUsers.get(_id).add(socket.id);
    userInfo.set(_id, { _id, fname, lname, role });
    broadcastOnline();

    // Send last 50 unread notifications on connect
    const recentNotifications = await db.select().from(notifications)
      .where(eq(notifications.userId, _id)).orderBy(desc(notifications.createdAt)).limit(50);
    socket.emit('notification:history', toClient(recentNotifications.reverse()));

    // ── Chat ──────────────────────────────────────────────────────────────────

    socket.on('chat:join', ({ channel }) => {
      if (channel === 'all') return;
      if (channel.startsWith('dm_')) {
        const ids = channel.replace('dm_', '').split('_');
        if (ids.includes(_id)) socket.join(channel);
      }
    });

    socket.on('chat:send', async ({ channel, content }) => {
      if (!content?.trim()) return;
      // Validate access
      if (channel !== 'all') {
        if (!channel.startsWith('dm_')) return;
        const ids = channel.replace('dm_', '').split('_');
        if (!ids.includes(_id)) return;
      }
      const [msg] = await db.insert(messages).values({ fromId: _id, channel, content: content.trim() }).returning();
      const populated = { ...msg, from: { _id, fname, lname } };
      io.to(channel).emit('chat:message', toClient(populated));
    });

    socket.on('chat:history', async ({ channel }) => {
      // Validate access before returning history
      if (channel !== 'all') {
        if (!channel.startsWith('dm_')) return;
        const ids = channel.replace('dm_', '').split('_');
        if (!ids.includes(_id)) return;
        socket.join(channel); // ensure joined for future messages
      }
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

    // ── Notifications ─────────────────────────────────────────────────────────

    socket.on('notification:read', async ({ id }) => {
      await db.update(notifications).set({ read: true }).where(and(eq(notifications.id, id), eq(notifications.userId, _id)));
    });

    socket.on('notification:read-all', async () => {
      await db.update(notifications).set({ read: true }).where(and(eq(notifications.userId, _id), eq(notifications.read, false)));
    });

    // ── Disconnect ────────────────────────────────────────────────────────────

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
