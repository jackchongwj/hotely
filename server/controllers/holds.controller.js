import { PaymentError } from '../services/payments.service.js';
import { captureHold, holdsFor, placeHold, releaseHold } from '../services/holds.service.js';
import { depositSummary } from '../services/deposits.service.js';
import { populateInvoice } from './invoice.controller.js';
import { toClient } from '../utils/serialize.js';

const fail = (res, error) => {
  if (error instanceof PaymentError) return res.status(error.status).json({ message: error.message });
  console.error('Holds error:', error);
  return res.status(500).json({ message: 'Something went wrong with the card hold.' });
};

export const listHolds = async (req, res) => {
  try { res.json({ holds: (await holdsFor(req.params.id)).map(toClient) }); } catch (e) { fail(res, e); }
};

export const createHold = async (req, res) => {
  try { res.status(201).json({ hold: toClient(await placeHold(req.params.id, req.body, req.user?.id)) }); } catch (e) { fail(res, e); }
};

export const releaseCardHold = async (req, res) => {
  try { res.json({ hold: toClient(await releaseHold(req.params.id, req.user?.id)) }); } catch (e) { fail(res, e); }
};

export const captureCardHold = async (req, res) => {
  try {
    const { hold, invoice } = await captureHold(req.params.id, req.body?.amount, req.user?.id);
    res.json({ hold: toClient(hold), invoice: toClient(await populateInvoice(invoice.id)) });
  } catch (e) { fail(res, e); }
};

export const getDeposit = async (req, res) => {
  try { res.json(await depositSummary(req.params.id)); } catch (e) { fail(res, e); }
};
