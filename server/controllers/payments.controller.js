import { getProvider, listProviders } from '../payments/index.js';
import { PaymentError } from '../services/payments.service.js';
import {
  availableGateways, cancelLink, completeSandbox, createLink, getPayPage, linksForInvoice, payNow, publicApiUrl, settleFromEvent, startCheckout,
} from '../services/paymentLinks.service.js';

const fail = (res, error) => {
  if (error instanceof PaymentError) return res.status(error.status).json({ message: error.message });
  console.error('Payments error:', error);
  return res.status(500).json({ message: 'Something went wrong with the payment.' });
};

// ── Staff ───────────────────────────────────────────────────────────────────────

export const getProviders = (_req, res) => {
  res.json({
    providers: listProviders().map((p) => ({ ...p, webhookUrl: p.webhookPath ? `${publicApiUrl()}${p.webhookPath}` : null })),
  });
};

export const getAvailableGateways = async (_req, res) => {
  try { res.json(await availableGateways()); } catch (e) { fail(res, e); }
};

export const payInvoiceNow = async (req, res) => {
  try { res.status(201).json(await payNow(req.params.id, req.body ?? {}, req.user?.id)); } catch (e) { fail(res, e); }
};

export const createPaymentLink = async (req, res) => {
  try { res.status(201).json({ link: await createLink(req.params.id, req.body ?? {}, req.user?.id) }); } catch (e) { fail(res, e); }
};

export const listPaymentLinks = async (req, res) => {
  try { res.json({ links: await linksForInvoice(req.params.id) }); } catch (e) { fail(res, e); }
};

export const cancelPaymentLink = async (req, res) => {
  try { res.json({ link: await cancelLink(req.params.id) }); } catch (e) { fail(res, e); }
};

// ── The guest's pay page (no sign-in) ───────────────────────────────────────────

export const publicPayPage = async (req, res) => {
  try { res.json(await getPayPage(req.params.token)); } catch (e) { fail(res, e); }
};

export const publicCheckout = async (req, res) => {
  try { res.json(await startCheckout(req.params.token, req.body?.provider)); } catch (e) { fail(res, e); }
};

export const publicSandboxComplete = async (req, res) => {
  try {
    await completeSandbox(req.params.token, req.body?.providerRef);
    res.json({ status: 'paid' });
  } catch (e) { fail(res, e); }
};

// ── Gateway webhooks ────────────────────────────────────────────────────────────
// A failed signature is 401. Anything genuine we cannot match, or do not act on, is 200 so the gateway stops retrying.

const webhook = (providerId, read) => async (req, res) => {
  let event;
  try {
    event = read(getProvider(providerId), req);
  } catch (error) {
    console.warn(`Rejected ${providerId} webhook: ${error.message}`);
    return res.status(401).json({ message: 'Invalid signature' });
  }
  try {
    res.json({ received: true, ...(await settleFromEvent(providerId, event)) });
  } catch (error) {
    console.error(`${providerId} webhook could not be applied:`, error);
    res.status(500).json({ message: 'Could not apply the payment' }); // the gateway will retry
  }
};

export const billplzWebhook = webhook('billplz', (provider, req) => provider.parseWebhook({ body: req.body }));
export const stripeWebhook = webhook('stripe', (provider, req) => provider.parseWebhook({ rawBody: req.rawBody, headers: req.headers }));
