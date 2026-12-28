// Hotel Settings → Email Confirmations: what the card shows, and the "send a test email" button.
// Creates its own staff user in DATABASE_URL and removes it afterwards. No real mail is ever sent.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { eq } from 'drizzle-orm';
import { startServer, stopServer, forgetAnonymousLogs } from './server.js';

const { getDb, closeDb } = await import('../db/client.js');
const s = await import('../db/schema.js');

const ON = 5109, OFF = 5110, NO_SENDER = 5111;
const KEY = 're_test_key_that_must_never_be_shown';
const startedAt = new Date();
let on, off, noSender, db, admin, staff, adminCookie, staffCookie;

const cookieFor = (user) => `accessToken=${jwt.sign({ id: user.id, email: user.email, role: user.role }, process.env.JWT_SECRET, { expiresIn: '10m' })}`;
const call = async (port, method, path, { body, cookie = adminCookie } = {}) => {
  const res = await fetch(`http://localhost:${port}${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, text, body: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};

// The server logs what this user does, and those rows point at the user.
const removeStaff = async () => {
  const rows = await db.select().from(s.users).where(eq(s.users.email, 'emailsettings@example.com'));
  for (const u of rows) {
    await db.delete(s.activityLogs).where(eq(s.activityLogs.userId, u.id));
    await db.delete(s.users).where(eq(s.users.id, u.id));
  }
};

before(async () => {
  db = getDb();
  await removeStaff();
  [staff] = await db.insert(s.users).values({ fname: 'Mail', lname: 'Settingstest', email: 'emailsettings@example.com', role: 'User', password: await bcrypt.hash('Password@123', 10) }).returning();
  [admin] = await db.select().from(s.users).where(eq(s.users.role, 'Administrator'));
  adminCookie = cookieFor(admin);
  staffCookie = cookieFor(staff);
  on = await startServer(ON, { RESEND_API_KEY: KEY, FROM_EMAIL: 'hotels@mail.test.example', SMTP_HOST: '', PAY_LINK_REMINDER_HOURS: '12', PUBLIC_RATE_LIMIT_MAX: '500' });
  off = await startServer(OFF, { RESEND_API_KEY: '', FROM_EMAIL: '', SMTP_HOST: '', SMTP_USER: '' });
  noSender = await startServer(NO_SENDER, { RESEND_API_KEY: KEY, FROM_EMAIL: '', SMTP_FROM: '', SMTP_USER: '', SMTP_HOST: '' });
});

after(async () => {
  await Promise.all([on, off, noSender].map((p) => p && stopServer(p)));
  await forgetAnonymousLogs(db, startedAt);
  await removeStaff();
  await closeDb();
});

describe('email status card', () => {
  test('shows the connected service, the sender address and the reminder setting', async () => {
    const { status, body, text } = await call(ON, 'GET', '/api/settings/email');
    assert.equal(status, 200);
    assert.equal(body.connected, true);
    assert.equal(body.provider, 'resend');
    assert.equal(body.from, 'hotels@mail.test.example');
    assert.deepEqual(body.missing, []);
    assert.equal(body.reminderHours, 12);
    assert.ok(!text.includes(KEY), 'the API key must never leave the server');
  });

  test('says what is missing when nothing is connected', async () => {
    const { body } = await call(OFF, 'GET', '/api/settings/email');
    assert.equal(body.connected, false);
    assert.equal(body.provider, null);
    assert.match(body.missing.join(' '), /RESEND_API_KEY/);
  });

  test('says so when the service is connected but has no sender address', async () => {
    const { body } = await call(NO_SENDER, 'GET', '/api/settings/email');
    assert.equal(body.connected, false);
    assert.deepEqual(body.missing, ['FROM_EMAIL']);
  });

  test('is for administrators only', async () => {
    assert.equal((await call(ON, 'GET', '/api/settings/email', { cookie: staffCookie })).status, 403);
    assert.equal((await call(ON, 'POST', '/api/settings/email/test', { cookie: staffCookie, body: { to: 'a@gmail.com' } })).status, 403);
  });
});

describe('test email', () => {
  test('is refused while no email service is connected', async () => {
    const { status, body } = await call(OFF, 'POST', '/api/settings/email/test', { body: { to: 'owner@gmail.com' } });
    assert.equal(status, 400);
    assert.match(body.message, /not connected/i);
  });

  test('is refused for something that is not an address, and for addresses that can never receive mail', async () => {
    const bad = await call(ON, 'POST', '/api/settings/email/test', { body: { to: 'not-an-address' } });
    assert.equal(bad.status, 400);
    assert.match(bad.body.message, /valid email/i);
    const reserved = await call(ON, 'POST', '/api/settings/email/test', { body: { to: 'someone@example.com' } });
    assert.equal(reserved.status, 400);
    assert.match(reserved.body.message, /cannot receive/i);
  });
});
