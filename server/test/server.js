import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

export const root = fileURLToPath(new URL('..', import.meta.url));
dotenv.config({ path: `${root}.env` });

// Blank email settings so tests never send mail, and no reminder job runs behind a test's back (dotenv does not override these).
const noEmail = { RESEND_API_KEY: '', SMTP_HOST: '', PAY_LINK_REMINDER_HOURS: '0', NIGHT_AUDIT_AUTO: 'off', SEASONS_AUTO: 'off' };

export const startServer = async (port, env = {}) => {
  const child = spawn('node', ['index.js'], { cwd: root, env: { ...process.env, ...noEmail, ...env, PORT: String(port) } });
  child.stderr.on('data', (d) => process.env.TEST_SERVER_STDERR && process.stderr.write(d));
  await new Promise((resolve, reject) => {
    child.on('exit', (code) => reject(new Error(`server exited with ${code}`)));
    child.stdout.on('data', (chunk) => String(chunk).includes('Server started') && resolve());
  });
  return child;
};

export const stopServer = async (child) => {
  if (child.exitCode !== null) return;
  child.kill();
  await once(child, 'exit');
};

// Tests act as the real administrator and as anonymous visitors, which leaves log
// rows no fixture owns. Remove everything logged since the test file started
// (run tests against a development database, not one people are using).
export const forgetAnonymousLogs = async (db, since) => {
  const { activityLogs } = await import('../db/schema.js');
  const { gte } = await import('drizzle-orm');
  await db.delete(activityLogs).where(gte(activityLogs.createdAt, since));
};

/**
 * Prices in some tests assume no tax. Sets the tax settings to 0 for the file and returns a function that puts the
 * hotel's own values back (call it in `after`).
 */
export const pinNoTaxes = async (db, hotelSettings) => {
  const keys = ['taxRate', 'sstRate', 'tourismTaxPerNight'];
  const [row] = await db.select().from(hotelSettings).limit(1);
  const saved = Object.fromEntries(keys.map((k) => [k, row[k] ?? 0]));
  await db.update(hotelSettings).set(Object.fromEntries(keys.map((k) => [k, 0])));
  return () => db.update(hotelSettings).set(saved);
};

