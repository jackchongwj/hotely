// A pretend gateway for trying the whole pay-link flow without any account: the "checkout" is a button on our own
// pay page. It is off unless PAYMENTS_SANDBOX=1 and can never run in production.
import crypto from 'node:crypto';

export default {
  id: 'sandbox',
  label: 'Test gateway (no real money)',
  description: 'For trying the pay-link flow end to end. Nothing is charged.',
  currencies: ['any'],
  webhookPath: null,
  envNames: ['PAYMENTS_SANDBOX'],

  missing() { return this.configured() ? [] : ['PAYMENTS_SANDBOX=1 (never in production)']; },
  configured: () => process.env.PAYMENTS_SANDBOX === '1' && process.env.NODE_ENV !== 'production',
  supports: () => true,

  async createCheckout({ returnUrl }) {
    const providerRef = `sbx_${crypto.randomBytes(8).toString('hex')}`;
    return { providerRef, url: `${returnUrl}${returnUrl.includes('?') ? '&' : '?'}sandbox=${providerRef}` };
  },
};
