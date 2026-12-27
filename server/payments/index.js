import billplz from './billplz.js';
import stripe from './stripe.js';
import sandbox from './sandbox.js';

const providers = [billplz, stripe, sandbox];

export const getProvider = (id) => providers.find((p) => p.id === id) ?? null;

/** What the settings page shows: each gateway, whether it is switched on, and which environment variables are missing. */
export const listProviders = () => providers.map((p) => ({
  id: p.id,
  label: p.label,
  description: p.description,
  currencies: p.currencies,
  webhookPath: p.webhookPath,
  envNames: p.envNames,
  configured: p.configured(),
  missing: p.missing(),
}));

/** Gateways a guest can use right now for a bill in `currency`. */
export const availableProviders = (currency) => providers.filter((p) => p.configured() && p.supports(currency));
