// Billplz (Malaysia): FPX online banking and wallets, paid in ringgit. The guest is sent to a hosted bill; Billplz
// then calls our webhook with a signed form-encoded body.
// Docs: https://www.billplz.com/api   Sandbox: https://www.billplz-sandbox.com
import crypto from 'node:crypto';

const REQUIRED = ['BILLPLZ_API_KEY', 'BILLPLZ_COLLECTION_ID', 'BILLPLZ_X_SIGNATURE_KEY'];

const apiBase = () => process.env.BILLPLZ_API_URL
  ?? (process.env.BILLPLZ_ENV === 'production' ? 'https://www.billplz.com/api' : 'https://www.billplz-sandbox.com/api');

/** The X-Signature Billplz puts on a callback: key+value pairs sorted, joined with "|", HMAC-SHA256. */
export const billplzSignature = (params, key) => {
  const source = Object.entries(params)
    .filter(([name]) => name !== 'x_signature')
    .map(([name, value]) => `${name}${value}`)
    .sort()
    .join('|');
  return crypto.createHmac('sha256', key).update(source).digest('hex');
};

const sameSignature = (given, expected) => {
  const a = Buffer.from(String(given ?? ''));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

export default {
  id: 'billplz',
  label: 'Billplz (FPX & Malaysian wallets)',
  description: 'Online banking (FPX) and local wallets for guests paying in ringgit.',
  currencies: ['MYR'],
  webhookPath: '/api/webhooks/billplz',
  envNames: REQUIRED,

  missing: () => REQUIRED.filter((name) => !process.env[name]),
  configured() { return this.missing().length === 0; },
  supports: (currency) => currency === 'MYR',

  async createCheckout({ link, invoice, guest, amount, returnUrl, callbackUrl }) {
    if (!guest?.email && !guest?.phone) throw new Error('Billplz needs the guest\'s email or phone number to create a bill.');
    const form = new URLSearchParams({
      collection_id: process.env.BILLPLZ_COLLECTION_ID,
      name: `${guest.firstName ?? ''} ${guest.lastName ?? ''}`.trim() || 'Hotel guest',
      amount: String(Math.round(amount * 100)), // Billplz counts in sen
      callback_url: callbackUrl,
      redirect_url: returnUrl,
      description: `Invoice ${invoice.invoiceNumber}`.slice(0, 200),
      reference_1_label: 'Payment link',
      reference_1: link.id,
      deliver: 'false', // we send the link ourselves
    });
    if (guest.email) form.set('email', guest.email);
    else form.set('mobile', guest.phone);

    const res = await fetch(`${apiBase()}/v3/bills`, {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${process.env.BILLPLZ_API_KEY}:`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.id || !body.url) {
      const reason = body?.error?.message ?? (Array.isArray(body?.error?.message) ? body.error.message.join(', ') : `status ${res.status}`);
      throw new Error(`Billplz could not create the bill (${reason}).`);
    }
    return { providerRef: body.id, url: body.url };
  },

  /** Verifies the callback and reads it. Throws if the signature does not match. */
  parseWebhook({ body = {} }) {
    const key = process.env.BILLPLZ_X_SIGNATURE_KEY;
    if (!key) throw new Error('Billplz signature key is not configured.');
    if (!sameSignature(body.x_signature, billplzSignature(body, key))) throw new Error('Invalid Billplz signature.');
    return {
      providerRef: body.id,
      linkId: body.reference_1,
      paid: body.paid === 'true' || body.paid === true,
      amount: Number(body.paid_amount ?? 0) / 100,
    };
  },
};
