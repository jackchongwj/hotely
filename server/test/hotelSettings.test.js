// Hotel Settings: the business's tax registration details used on invoices and e-invoices.
// Restores the settings it changes. No other data is created.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { eq } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');

const PORT = 5114;
const startedAt = new Date();
let server, db, staff, adminCookie, staffCookie, original, originalPhone;

const cookieFor = (u) => `accessToken=${jwt.sign({ id: u.id, email: u.email, role: u.role }, process.env.JWT_SECRET, { expiresIn: '10m' })}`;
const call = async (method, path, { body, cookie = adminCookie } = {}) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const removeStaff = async () => {
  for (const u of await db.select().from(s.users).where(eq(s.users.email, 'hotelsettings@example.com'))) {
    await db.delete(s.activityLogs).where(eq(s.activityLogs.userId, u.id));
    await db.delete(s.users).where(eq(s.users.id, u.id));
  }
};

before(async () => {
  db = getDb();
  await removeStaff();
  [staff] = await db.insert(s.users).values({ fname: 'Set', lname: 'Tings', email: 'hotelsettings@example.com', role: 'User', password: await bcrypt.hash('Password@123', 10) }).returning();
  const [admin] = await db.select().from(s.users).where(eq(s.users.role, 'Administrator'));
  adminCookie = cookieFor(admin); staffCookie = cookieFor(staff);
  const [row] = await db.select().from(s.hotelSettings).limit(1);
  original = {
    taxId: row?.taxId ?? '', eInvoiceClassification: row?.eInvoiceClassification ?? '',
    sstRate: row?.sstRate ?? 0, tourismTaxPerNight: row?.tourismTaxPerNight ?? 0,
    emailSenderName: row?.emailSenderName ?? '', emailSenderAddress: row?.emailSenderAddress ?? '',
  };
  originalPhone = row?.phone ?? '';
  server = await startServer(PORT);
});

after(async () => {
  if (server) await stopServer(server);
  await new Promise((resolve) => setTimeout(resolve, 300));
  await db.update(s.hotelSettings).set({ ...original, phone: originalPhone });
  await removeStaff();
  await forgetAnonymousLogs(db, startedAt);
  await closeDb();
});

describe('tax registration details', () => {
  test('are saved and read back', async () => {
    const saved = await call('PUT', '/api/settings/hotel', { body: { taxId: ' C2584563020 ', eInvoiceClassification: '022' } });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.settings.taxId, 'C2584563020');
    const { body } = await call('GET', '/api/settings/hotel');
    assert.equal(body.settings.taxId, 'C2584563020');
    assert.equal(body.settings.eInvoiceClassification, '022');
  });

  test('can be cleared', async () => {
    const cleared = await call('PUT', '/api/settings/hotel', { body: { taxId: '', eInvoiceClassification: '' } });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.settings.taxId, '');
  });

  test('refuse characters that are not part of an identifier', async () => {
    const bad = await call('PUT', '/api/settings/hotel', { body: { taxId: 'C25 <script>' } });
    assert.equal(bad.status, 400);
    assert.match(bad.body.message, /tax identification/i);
    assert.equal((await call('PUT', '/api/settings/hotel', { body: { taxId: 'A'.repeat(21) } })).status, 400);
    assert.equal((await call('PUT', '/api/settings/hotel', { body: { eInvoiceClassification: '02 2!' } })).status, 400);
    assert.equal((await call('PUT', '/api/settings/hotel', { body: { eInvoiceClassification: 'ABCDEFGHIJK' } })).status, 400);
    const { body } = await call('GET', '/api/settings/hotel');
    assert.equal(body.settings.taxId, '');
  });

  test('can only be changed by an administrator', async () => {
    assert.equal((await call('PUT', '/api/settings/hotel', { cookie: staffCookie, body: { taxId: 'C1' } })).status, 403);
  });
});

describe('which fields the settings form can change', () => {
  test('ignores columns the form does not own, such as the email sender and the row id', async () => {
    const before = (await call('GET', '/api/settings/hotel')).body.settings;
    const res = await call('PUT', '/api/settings/hotel', { body: { name: before.name, emailSenderName: 'Evil', emailSenderAddress: 'evil@mail.test.example', _id: '00000000-0000-4000-8000-000000000000', id: '00000000-0000-4000-8000-000000000000' } });
    assert.equal(res.status, 200);
    const after = (await call('GET', '/api/settings/hotel')).body.settings;
    assert.equal(after.emailSenderName, before.emailSenderName ?? '');
    assert.equal(after.emailSenderAddress, before.emailSenderAddress ?? '');
    assert.equal(after._id, before._id);
  });

  test('still saves the fields it owns', async () => {
    const saved = await call('PUT', '/api/settings/hotel', { body: { phone: '+60 3 0000 0000' } });
    assert.equal(saved.body.settings.phone, '+60 3 0000 0000');
    const row = (await call('GET', '/api/settings/hotel')).body.settings;
    await call('PUT', '/api/settings/hotel', { body: { phone: row.phone === '+60 3 0000 0000' ? originalPhone : row.phone } });
  });
});

describe('sales and tourism tax settings', () => {
  test('are saved as a percentage and a per-night amount', async () => {
    const saved = await call('PUT', '/api/settings/hotel', { body: { sstRate: 8, tourismTaxPerNight: 10 } });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.settings.sstRate, 8);
    assert.equal(saved.body.settings.tourismTaxPerNight, 10);
  });

  test('refuse a rate outside 0 to 100 or a negative amount', async () => {
    assert.equal((await call('PUT', '/api/settings/hotel', { body: { sstRate: 101 } })).status, 400);
    assert.equal((await call('PUT', '/api/settings/hotel', { body: { sstRate: -1 } })).status, 400);
    assert.equal((await call('PUT', '/api/settings/hotel', { body: { tourismTaxPerNight: -5 } })).status, 400);
    assert.equal((await call('PUT', '/api/settings/hotel', { body: { sstRate: 'abc' } })).status, 400);
  });
});
