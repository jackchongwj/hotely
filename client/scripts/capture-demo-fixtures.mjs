// Dumps GET responses from a running, seeded server into src/demo/fixtures.json.
// Usage: node scripts/capture-demo-fixtures.mjs [baseUrl]
import { writeFileSync } from 'node:fs';

const base = process.argv[2] ?? 'http://localhost:5001';
const login = await fetch(`${base}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'admin@hotely.com', password: 'Admin@123' }),
});
if (!login.ok) throw new Error(`login failed: ${login.status}`);
const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

const get = async (path) => {
  const res = await fetch(base + path, { headers: { cookie } });
  if (!res.ok) throw new Error(`${path} -> ${res.status}`);
  return res.json();
};

const today = new Date().toISOString().slice(0, 10);
const fixtures = {
  capturedOn: today,
  user: (await login.json()).user,
  reservations: (await get('/api/reservation-list?limit=1000')).reservations,
  rooms: (await get('/api/room-rack')).rooms,
  roomDetails: (await get('/api/room-detail')).roomDetails,
  guests: (await get('/api/guests?limit=1000')).guests,
  housekeeping: (await get('/api/housekeeping')).tasks,
  inventory: (await get('/api/inventory?limit=1000')).inventory,
  users: (await get('/api/users')).users,
  staff: (await get('/api/staff')).staff,
  notifications: (await get('/api/notifications')).notifications,
  activity: (await get('/api/activity-log?limit=1000')).logs,
  settings: {
    ...(await get('/api/settings/hotel')).settings,
    bankName: 'Demo Bank', bankAccountName: 'Hotely Demo Hotel', bankAccountNumber: '0000000000',
  },
  announcements: (await get('/api/announcements')).announcements,
  shifts: (await get('/api/shifts')).shifts,
  tickets: (await get('/api/maintenance?limit=1000')).tickets,
  ticketStats: await get('/api/maintenance/stats'),
  analytics: {
    occupancyTrend: await get('/api/analytics/occupancy-trend'),
    revenueByType: await get('/api/analytics/revenue-by-type'),
    kpis: await get('/api/analytics/kpis'),
    revenueTrend: await get('/api/analytics/revenue-trend'),
    bookingChannels: await get('/api/analytics/booking-channels'),
    monthly: await get('/api/analytics/monthly'),
  },
};
writeFileSync(new URL('../src/demo/fixtures.json', import.meta.url), JSON.stringify(fixtures, null, 1));
for (const [k, v] of Object.entries(fixtures)) console.log(k.padEnd(14), Array.isArray(v) ? v.length : typeof v);
