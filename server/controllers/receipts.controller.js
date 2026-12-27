import multer from 'multer';
import { PaymentError } from '../services/payments.service.js';
import { attachReceipt, MAX_RECEIPT_BYTES, receiptFile, removeReceipt } from '../services/receipts.service.js';
import { populateInvoice } from './invoice.controller.js';
import { toClient } from '../utils/serialize.js';

// Held in memory so the file can be checked before anything touches the disk.
const readUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_RECEIPT_BYTES, files: 1 } }).single('receipt');

const fail = (res, error) => {
  if (error instanceof PaymentError) return res.status(error.status).json({ message: error.message });
  if (error?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ message: 'Receipts can be at most 5 MB.' });
  if (error?.name === 'MulterError') return res.status(400).json({ message: 'Choose one photo or PDF of the receipt to upload.' });
  console.error('Receipt error:', error);
  return res.status(500).json({ message: 'Something went wrong with the receipt.' });
};

const parse = (req, res) => new Promise((resolve, reject) => readUpload(req, res, (error) => (error ? reject(error) : resolve())));

export const uploadReceipt = async (req, res) => {
  try {
    await parse(req, res);
    await attachReceipt(req.params.id, req.params.paymentId, req.file);
    res.json({ message: 'Receipt saved', invoice: toClient(await populateInvoice(req.params.id)) });
  } catch (e) { fail(res, e); }
};

export const downloadReceipt = async (req, res) => {
  try {
    const { file, type, name } = await receiptFile(req.params.id, req.params.paymentId);
    // Private to the signed-in user: never let a CDN or shared cache keep a copy.
    res.set({ 'Content-Type': type, 'Content-Disposition': `inline; filename="${encodeURIComponent(name)}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
    res.sendFile(file);
  } catch (e) { fail(res, e); }
};

export const deleteReceipt = async (req, res) => {
  try {
    await removeReceipt(req.params.id, req.params.paymentId);
    res.json({ message: 'Receipt removed', invoice: toClient(await populateInvoice(req.params.id)) });
  } catch (e) { fail(res, e); }
};
