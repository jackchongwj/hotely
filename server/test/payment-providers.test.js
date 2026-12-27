// Gateway adapters in isolation: what each one needs to be switched on, and how it proves a webhook is genuine.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import billplz, { billplzSignature } from '../payments/billplz.js';
import stripe, { stripeSignatureHeader } from '../payments/stripe.js';
import sandbox from '../payments/sandbox.js';
import { listProviders, getProvider } from '../payments/index.js';

const KEYS = ['BILLPLZ_API_KEY', 'BILLPLZ_COLLECTION_ID', 'BILLPLZ_X_SIGNATURE_KEY', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'PAYMENTS_SANDBOX', 'NODE_ENV'];
let saved;
beforeEach(() => { saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]])); KEYS.forEach((k) => delete process.env[k]); });
afterEach(() => { KEYS.forEach((k) => (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]))); });

test('with no keys set, every gateway says it is not configured and names what is missing', () => {
  const byId = Object.fromEntries(listProviders().map((p) => [p.id, p]));
  assert.equal(byId.billplz.configured, false);
  assert.deepEqual(byId.billplz.missing, ['BILLPLZ_API_KEY', 'BILLPLZ_COLLECTION_ID', 'BILLPLZ_X_SIGNATURE_KEY']);
  assert.equal(byId.stripe.configured, false);
  assert.deepEqual(byId.stripe.missing, ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET']);
  assert.equal(byId.sandbox.configured, false);
});

test('each gateway switches on once its keys are present', () => {
  process.env.BILLPLZ_API_KEY = 'k'; process.env.BILLPLZ_COLLECTION_ID = 'c'; process.env.BILLPLZ_X_SIGNATURE_KEY = 's';
  process.env.STRIPE_SECRET_KEY = 'sk_test_1'; process.env.STRIPE_WEBHOOK_SECRET = 'whsec_1';
  process.env.PAYMENTS_SANDBOX = '1';
  assert.ok(listProviders().every((p) => p.configured && p.missing.length === 0));
});

test('the test gateway can never be switched on in production', () => {
  process.env.PAYMENTS_SANDBOX = '1';
  process.env.NODE_ENV = 'production';
  assert.equal(sandbox.configured(), false);
});

test('Billplz only takes Malaysian ringgit; Stripe takes any currency', () => {
  assert.equal(billplz.supports('MYR'), true);
  assert.equal(billplz.supports('USD'), false);
  assert.equal(stripe.supports('USD'), true);
  assert.equal(stripe.supports('MYR'), true);
});

test('an unknown gateway id is refused', () => {
  assert.equal(getProvider('paypal'), null);
});

// ── Billplz ─────────────────────────────────────────────────────────────────────

const billplzCallback = (key, overrides = {}) => {
  const params = { id: 'bill_1', collection_id: 'c', paid: 'true', state: 'paid', amount: '25000', paid_amount: '25000', due_at: '2036-05-10', email: 'a@b.c', mobile: '', name: 'Guest', url: 'https://billplz.test/bill_1', paid_at: '2036-05-01 10:00:00 +0800', reference_1: 'link-123', ...overrides };
  return { ...params, x_signature: billplzSignature(params, key) };
};

test('Billplz signs a callback by sorting key+value pairs, joining with "|" and HMAC-SHA256', () => {
  const params = { b: '2', a: '1', x_signature: 'ignored' };
  const expected = crypto.createHmac('sha256', 'sekret').update('a1|b2').digest('hex');
  assert.equal(billplzSignature(params, 'sekret'), expected);
});

test('a correctly signed Billplz callback is accepted and read as a payment of the paid amount', () => {
  process.env.BILLPLZ_X_SIGNATURE_KEY = 'sig-key';
  const event = billplz.parseWebhook({ body: billplzCallback('sig-key') });
  assert.deepEqual(event, { providerRef: 'bill_1', linkId: 'link-123', paid: true, amount: 250 });
});

test('a Billplz callback for an unpaid bill is read as not paid', () => {
  process.env.BILLPLZ_X_SIGNATURE_KEY = 'sig-key';
  const event = billplz.parseWebhook({ body: billplzCallback('sig-key', { paid: 'false', state: 'due', paid_amount: '0' }) });
  assert.equal(event.paid, false);
});

test('a Billplz callback with a wrong or missing signature is rejected', () => {
  process.env.BILLPLZ_X_SIGNATURE_KEY = 'sig-key';
  assert.throws(() => billplz.parseWebhook({ body: billplzCallback('some-other-key') }), /signature/i);
  const { x_signature, ...unsigned } = billplzCallback('sig-key');
  assert.throws(() => billplz.parseWebhook({ body: unsigned }), /signature/i);
  const tampered = { ...billplzCallback('sig-key'), paid_amount: '99999' };
  assert.throws(() => billplz.parseWebhook({ body: tampered }), /signature/i);
});

// ── Stripe ──────────────────────────────────────────────────────────────────────

const stripeEvent = (overrides = {}) => JSON.stringify({
  id: 'evt_1', type: 'checkout.session.completed',
  data: { object: { id: 'cs_test_1', payment_status: 'paid', amount_total: 25000, currency: 'myr', client_reference_id: 'link-123', ...overrides } },
});

test('Stripe webhooks are verified against the raw body with the signing secret', () => {
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_abc';
  const rawBody = Buffer.from(stripeEvent());
  const header = stripeSignatureHeader(rawBody, 'whsec_abc');
  assert.deepEqual(stripe.parseWebhook({ rawBody, headers: { 'stripe-signature': header } }), { providerRef: 'cs_test_1', linkId: 'link-123', paid: true, amount: 250 });
});

test('a Stripe webhook with the wrong secret, a changed body or an old timestamp is rejected', () => {
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_abc';
  const rawBody = Buffer.from(stripeEvent());
  assert.throws(() => stripe.parseWebhook({ rawBody, headers: { 'stripe-signature': stripeSignatureHeader(rawBody, 'whsec_other') } }), /signature/i);
  const header = stripeSignatureHeader(rawBody, 'whsec_abc');
  assert.throws(() => stripe.parseWebhook({ rawBody: Buffer.from(stripeEvent({ amount_total: 1 })), headers: { 'stripe-signature': header } }), /signature/i);
  const old = stripeSignatureHeader(rawBody, 'whsec_abc', Math.floor(Date.now() / 1000) - 3600);
  assert.throws(() => stripe.parseWebhook({ rawBody, headers: { 'stripe-signature': old } }), /too old|timestamp/i);
  assert.throws(() => stripe.parseWebhook({ rawBody, headers: {} }), /signature/i);
});

test('Stripe events other than a completed payment are read as nothing to do', () => {
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_abc';
  const rawBody = Buffer.from(JSON.stringify({ id: 'evt_2', type: 'charge.refunded', data: { object: {} } }));
  const header = stripeSignatureHeader(rawBody, 'whsec_abc');
  assert.equal(stripe.parseWebhook({ rawBody, headers: { 'stripe-signature': header } }), null);
});

test('a Stripe checkout session that is not paid yet is not treated as a payment', () => {
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_abc';
  const rawBody = Buffer.from(stripeEvent({ payment_status: 'unpaid' }));
  const event = stripe.parseWebhook({ rawBody, headers: { 'stripe-signature': stripeSignatureHeader(rawBody, 'whsec_abc') } });
  assert.equal(event.paid, false);
});
