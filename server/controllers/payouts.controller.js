import { PaymentError } from '../services/payments.service.js';
import { listPayouts, markPayoutReceived } from '../services/ota.service.js';
import { populateInvoice } from './invoice.controller.js';
import { toClient } from '../utils/serialize.js';

const fail = (res, error) => {
  if (error instanceof PaymentError) return res.status(error.status).json({ message: error.message });
  console.error('Payout error:', error);
  return res.status(500).json({ message: 'Something went wrong with the payout.' });
};

export const getPayouts = async (req, res) => {
  try {
    const status = ['pending', 'received'].includes(req.query.status) ? req.query.status : 'all';
    res.json(toClient(await listPayouts(status)));
  } catch (e) { fail(res, e); }
};

export const receivePayout = async (req, res) => {
  try {
    await markPayoutReceived(req.params.id, req.params.paymentId, req.body);
    res.json({ message: 'Payout marked as received', invoice: toClient(await populateInvoice(req.params.id)) });
  } catch (e) { fail(res, e); }
};
