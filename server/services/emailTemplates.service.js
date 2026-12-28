import crypto from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { emailTemplates } from '../db/schema.js';
import { getHotel } from '../emails/hotel.js';
import { unknownTokens } from '../emails/engine.js';
import { EVENTS, CUSTOM, allowedTokens, eventFor, isCustomKey, renderEvent, sampleContext } from '../emails/events.js';

const db = getDb();

export class TemplateError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const LIMITS = { subject: 200, body: 5000, name: 80 };

const tokenList = (def) => Object.entries(def.tokens).map(([token, description]) => ({ token, description }));
const blockList = (def) => def.blocks;

const present = (def, row) => {
  const base = row ?? null;
  const subject = base?.subject ?? def.defaults.subject;
  const body = base?.body ?? def.defaults.body;
  return {
    key: row?.key ?? def.key,
    kind: isCustomKey(row?.key) ? 'custom' : 'builtin',
    name: row?.name ?? def.name,
    when: def.when,
    subject, body,
    enabled: row ? row.enabled : true,
    customized: Boolean(row) && (subject !== def.defaults.subject || body !== def.defaults.body),
    tokens: tokenList(def),
    blocks: blockList(def),
    defaults: def.defaults,
    updatedAt: row?.updatedAt ?? null,
  };
};

/** What a new custom template starts as: the wording to begin from and the placeholders it may use. */
export const customStarter = () => ({ ...present(CUSTOM, null), key: 'custom-00000000', kind: 'custom', name: '', subject: CUSTOM.defaults.subject, body: CUSTOM.defaults.body });

/** Every built-in email (default wording unless edited), then the hotel's own custom templates. */
export const listTemplates = async () => {
  const rows = await db.select().from(emailTemplates).orderBy(asc(emailTemplates.name));
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
  return [
    ...Object.values(EVENTS).map((def) => present(def, byKey[def.key])),
    ...rows.filter((r) => isCustomKey(r.key)).map((r) => present(CUSTOM, r)),
  ];
};

const clean = (text, max, label) => {
  const value = String(text ?? '').replace(/\r\n/g, '\n').trim();
  if (!value) throw new TemplateError(400, `${label} cannot be empty.`);
  if (value.length > max) throw new TemplateError(400, `${label} can be at most ${max} characters.`);
  return value;
};

const validate = (def, { subject, body }) => {
  const template = { subject: clean(subject, LIMITS.subject, 'The subject').replace(/\s*\n\s*/g, ' '), body: clean(body, LIMITS.body, 'The message') };
  const unknown = unknownTokens(template, allowedTokens(def));
  if (unknown.length) throw new TemplateError(400, `${unknown.map((t) => `{{${t}}}`).join(', ')} ${unknown.length > 1 ? 'are not placeholders' : 'is not a placeholder'} this email can use.`);
  return template;
};

const definitionOrThrow = (key) => {
  const def = eventFor(key);
  if (!def) throw new TemplateError(404, 'That email template does not exist.');
  return def;
};

const rowFor = async (key) => (await db.select().from(emailTemplates).where(eq(emailTemplates.key, key)))[0] ?? null;

export const saveTemplate = async (key, input, userId = null) => {
  const def = definitionOrThrow(key);
  const template = validate(def, input);
  const row = await rowFor(key);
  const enabled = input.enabled === undefined ? row?.enabled ?? true : input.enabled === true;
  if (isCustomKey(key)) {
    if (!row) throw new TemplateError(404, 'That email template does not exist.');
    const name = clean(input.name ?? row.name, LIMITS.name, 'The name');
    const [saved] = await db.update(emailTemplates).set({ name, ...template, enabled, updatedById: userId, updatedAt: new Date() }).where(eq(emailTemplates.key, key)).returning();
    return present(def, saved);
  }
  const values = { name: def.name, ...template, enabled, updatedById: userId, updatedAt: new Date() };
  const [saved] = row
    ? await db.update(emailTemplates).set(values).where(eq(emailTemplates.key, key)).returning()
    : await db.insert(emailTemplates).values({ key, kind: 'builtin', ...values }).returning();
  return present(def, saved);
};

export const createCustomTemplate = async (input, userId = null) => {
  const name = clean(input.name, LIMITS.name, 'The name');
  const template = validate(CUSTOM, { subject: input.subject ?? CUSTOM.defaults.subject, body: input.body ?? CUSTOM.defaults.body });
  const key = `custom-${crypto.randomBytes(4).toString('hex')}`;
  const [saved] = await db.insert(emailTemplates).values({ key, kind: 'custom', name, ...template, enabled: true, updatedById: userId }).returning();
  return present(CUSTOM, saved);
};

/** A custom template is deleted; a built-in one cannot go, so editing and switching off are undone and the default wording returns. */
export const removeTemplate = async (key) => {
  const def = definitionOrThrow(key);
  const row = await rowFor(key);
  if (isCustomKey(key) && !row) throw new TemplateError(404, 'That email template does not exist.');
  if (row) await db.delete(emailTemplates).where(eq(emailTemplates.key, key));
  return isCustomKey(key) ? { deleted: true } : { reset: true, template: present(def, null) };
};

/** What an email would look like with sample details, using the wording in `input` (not yet saved) or the saved wording. */
export const previewTemplate = async (key, input = {}) => {
  const def = definitionOrThrow(key);
  const row = await rowFor(key);
  const template = validate(def, { subject: input.subject ?? row?.subject ?? def.defaults.subject, body: input.body ?? row?.body ?? def.defaults.body });
  const { subject, html } = renderEvent(def, sampleContext(def, await getHotel()), template);
  return { subject, html };
};

/**
 * The finished email for `key`, or null when the hotel has switched that email off.
 * `ctx` is the booking, payment or invoice it is about; the hotel's settings are added if the caller has not.
 */
export const composeEmail = async (key, ctx) => {
  const def = definitionOrThrow(key);
  const row = await rowFor(key);
  if (row && !row.enabled) return null;
  const hotel = ctx.hotel ?? await getHotel();
  return renderEvent(def, { ...ctx, hotel }, row ? { subject: row.subject, body: row.body } : undefined);
};
