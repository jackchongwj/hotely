// Stripe Checkout: cards and, where enabled on the account, FPX, GrabPay and other local methods. Used for foreign
// guests and any currency. Talks to the REST API directly, so no SDK is needed.
// Docs: https://docs.stripe.com/payments/checkout   Webhooks: https://docs.stripe.com/webhooks
import crypto from 'node:crypto';

const REQUIRED = ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'];
const TOLERANCE_SECONDS = 300;

const apiBase = () => process.env.STRIPE_API_URL ?? 'https://api.stripe.com';

const hmac = (payload, secret) => crypto.createHmac('sha256', secret).update(payload).digest('hex');

/** Builds the Stripe-Signature header Stripe would send. Used by the tests and by anyone replaying an event by hand. */
export const stripeSignatureHeader = (rawBody, secret, timestamp = Math.floor(Date.now() / 1000)) =>
  `t=${timestamp},v1=${hmac(`${timestamp}.${rawBody.toString('utf8')}`, secret)}`;

const verify = (rawBody, header, secret) => {
  if (!header || !rawBody) throw new Error('Missing Stripe signature.');
  const parts = String(header).split(',').map((p) => p.split('='));
  const timestamp = Number(parts.find(([k]) => k === 't')?.[1]);
  const signatures = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!timestamp || !signatures.length) throw new Error('Malformed Stripe signature.');

  const expected = Buffer.from(hmac(`${timestamp}.${rawBody.toString('utf8')}`, secret));
  const matches = signatures.some((sig) => {
    const given = Buffer.from(sig);
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  });
  if (!matches) throw new Error('Invalid Stripe signature.');
  if (Math.abs(Date.now() / 1000 - timestamp) > TOLERANCE_SECONDS) throw new Error('Stripe signature timestamp is too old.');
};

export default {
  id: 'stripe',
  label: 'Stripe (cards & international)',
  description: 'Visa, Mastercard, Amex and wallets for foreign guests, in any currency.',
  currencies: ['any'],
  webhookPath: '/api/webhooks/stripe',
  envNames: REQUIRED,

  missing: () => REQUIRED.filter((name) => !process.env[name]),
  configured() { return this.missing().length === 0; },
  supports: () => true,

  async createCheckout({ link, invoice, guest, amount, currency, returnUrl, cancelUrl }) {
    const form = new URLSearchParams({
      mode: 'payment',
      success_url: returnUrl,
      cancel_url: cancelUrl ?? returnUrl,
      client_reference_id: link.id,
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': currency.toLowerCase(),
      'line_items[0][price_data][unit_amount]': String(Math.round(amount * 100)),
      'line_items[0][price_data][product_data][name]': `Invoice ${invoice.invoiceNumber}`,
    });
    if (guest?.email) form.set('customer_email', guest.email);

    const res = await fetch(`${apiBase()}/v1/checkout/sessions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.id || !body.url) throw new Error(`Stripe could not start the checkout (${body?.error?.message ?? `status ${res.status}`}).`);
    return { providerRef: body.id, url: body.url };
  },

  /** Verifies the signature against the raw body. Returns null for events we do not act on. */
  parseWebhook({ rawBody, headers = {} }) {
    verify(rawBody, headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET);
    const event = JSON.parse(rawBody.toString('utf8'));
    if (event.type !== 'checkout.session.completed' && event.type !== 'checkout.session.async_payment_succeeded') return null;
    const session = event.data?.object ?? {};
    return {
      providerRef: session.id,
      linkId: session.client_reference_id,
      paid: session.payment_status === 'paid',
      amount: Number(session.amount_total ?? 0) / 100,
    };
  },
};
