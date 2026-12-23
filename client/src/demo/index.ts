// Entry point for the demo build: replaces window.fetch for /api and /auth requests
// and provides an in-browser stand-in for the Socket.IO connection.
import { db, uid, person, type Rec } from './store';
import { dispatch, restoreSession } from './routes';

type Listener = (...args: any[]) => void;

declare global {
  interface Window { __HOTELY_DEMO__?: boolean; __HOTELY_DEMO_IO__?: () => any }
}

const history: Record<string, Rec[]> = {};
const read = new Set<string>();

interface DemoGroup { _id: string; name: string; createdBy: string | null; members: { _id: string; fname: string; lname: string }[] }
const groups: DemoGroup[] = [];
const message = (channel: string, from: Rec, content: string, minutesAgo = 0) => ({
  _id: uid(), channel, content, from: { _id: from._id, fname: from.fname, lname: from.lname },
  createdAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
});

function seedHistory(me: Rec, other: Rec | undefined) {
  history.all ??= [
    message('all', other ?? me, 'Morning all, the east lift is back in service.', 95),
    message('all', me, 'Great, thanks. Arrivals list is printed.', 90),
  ];
  if (other) {
    const dm = `dm_${[me._id, other._id].sort().join('_')}`;
    history[dm] ??= [message(dm, other, 'Can you check Room 105 before the 3pm arrival?', 40)];
  }
}

function createDemoSocket() {
  const listeners = new Map<string, Listener[]>();
  const me = db.currentUser;
  const other = db.users.find((u) => u._id !== me._id);
  seedHistory(me, other);

  const fire = (event: string, ...args: any[]) => listeners.get(event)?.forEach((fn) => fn(...args));
  const later = (fn: () => void, ms: number) => window.setTimeout(fn, ms);

  const socket = {
    on(event: string, fn: Listener) {
      listeners.set(event, [...(listeners.get(event) ?? []), fn]);
      return socket;
    },
    emit(event: string, payload?: any, ack?: (res: any) => void) {
      if (event === 'chat:group:create') {
        const name = String(payload?.name ?? '').trim();
        const picked: string[] = (payload?.memberIds ?? []).filter((id: string) => id !== me._id);
        if (!name) return ack?.({ ok: false, error: 'Give the group a name.' }), socket;
        if (name.length > 40) return ack?.({ ok: false, error: 'Keep the name to 40 characters.' }), socket;
        if (!picked.length) return ack?.({ ok: false, error: 'Pick at least one other person.' }), socket;
        const people = [me, ...picked.map((id) => db.users.find((u) => u._id === id)).filter(Boolean) as Rec[]];
        const group: DemoGroup = { _id: uid(), name, createdBy: me._id, members: people.map((p) => ({ _id: p._id, fname: p.fname, lname: p.lname })) };
        groups.push(group);
        fire('chat:groups', { groups: [...groups] });
        ack?.({ ok: true, group });
      } else if (event === 'chat:group:update') {
        const group = groups.find((g) => g._id === payload?.groupId);
        if (!group) return ack?.({ ok: false, error: 'Group not found.' }), socket;
        if (typeof payload.name === 'string' && payload.name.trim()) group.name = payload.name.trim().slice(0, 40);
        for (const id of payload.addIds ?? []) {
          const u = db.users.find((x) => x._id === id);
          if (u && !group.members.some((m) => m._id === id)) group.members.push({ _id: u._id, fname: u.fname, lname: u.lname });
        }
        group.members = group.members.filter((m) => m._id === me._id || !(payload.removeIds ?? []).includes(m._id));
        fire('chat:groups', { groups: [...groups] });
        ack?.({ ok: true, group });
      } else if (event === 'chat:group:leave') {
        const at = groups.findIndex((g) => g._id === payload?.groupId);
        if (at >= 0) groups.splice(at, 1);
        fire('chat:groups', { groups: [...groups] });
        ack?.({ ok: true });
      } else if (event === 'chat:history') {
        fire('chat:history', { channel: payload.channel, messages: [...(history[payload.channel] ?? [])] });
      } else if (event === 'chat:send') {
        const text = String(payload.content ?? '').trim();
        if (!text) return;
        const msg = message(payload.channel, me, text);
        (history[payload.channel] ??= []).push(msg);
        fire('chat:message', msg);
        if (other) {
          later(() => {
            const reply = message(payload.channel, other, 'Got it. (This is a demo, so replies are canned.)');
            history[payload.channel].push(reply);
            fire('chat:message', reply);
          }, 1200);
        }
      } else if (event === 'chat:read') {
        read.add(payload.channel);
      } else if (event === 'notification:read') {
        const n = db.notifications.find((x) => x._id === payload.id);
        if (n) n.read = true;
      } else if (event === 'notification:read-all') {
        db.notifications.forEach((n) => { n.read = true; });
      }
      return socket;
    },
    disconnect() { listeners.clear(); },
  };

  later(() => {
    const counts: Record<string, number> = {};
    for (const [channel, list] of Object.entries(history)) {
      const n = read.has(channel) ? 0 : list.filter((m) => m.from._id !== me._id).length;
      if (n) counts[channel] = n;
    }
    fire('chat:groups', { groups: [...groups] });
    fire('chat:unread', { counts });
    fire('users:online', other ? [person(other)] : []);
    fire('notification:history', db.notifications);
  }, 0);
  return socket;
}

export function installDemo() {
  window.__HOTELY_DEMO__ = true;
  window.__HOTELY_DEMO_IO__ = createDemoSocket;
  restoreSession();

  const realFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url, window.location.origin);
    if (url.origin !== window.location.origin || !/^\/(api|auth)\//.test(url.pathname)) {
      return realFetch(input, init);
    }
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const raw = init?.body;
    const form = raw instanceof FormData ? raw : null;
    const body = typeof raw === 'string' && raw ? JSON.parse(raw) : {};
    await new Promise((r) => setTimeout(r, 80));
    return dispatch(method, url, body, form);
  };
}
