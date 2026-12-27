import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { and, eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { invoicePayments } from '../db/schema.js';
import { PaymentError } from './payments.service.js';

const db = getDb();

const uploadsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../uploads');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;

// What the file actually is, read from its first bytes. The name and the browser's content type are only claims.
const KINDS = [
  { type: 'image/png', ext: '.png', matches: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { type: 'image/jpeg', ext: '.jpg', matches: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: 'image/gif', ext: '.gif', matches: (b) => b.length > 6 && ['GIF87a', 'GIF89a'].includes(b.subarray(0, 6).toString('latin1')) },
  { type: 'image/webp', ext: '.webp', matches: (b) => b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
  { type: 'application/pdf', ext: '.pdf', matches: (b) => b.length > 5 && b.subarray(0, 5).toString('latin1') === '%PDF-' },
];
const NAME_OK = /\.(jpe?g|png|gif|webp|pdf)$/i;

const sniff = (buffer) => KINDS.find((kind) => kind.matches(buffer)) ?? null;
const typeOfStored = (filename) => KINDS.find((kind) => filename.endsWith(kind.ext))?.type ?? 'application/octet-stream';
const removeFile = (filename) => { if (filename) fs.rmSync(path.join(uploadsDir, path.basename(filename)), { force: true }); };

const findPayment = async (invoiceId, paymentId) => {
  if (!UUID.test(invoiceId ?? '') || !UUID.test(paymentId ?? '')) throw new PaymentError(404, 'Payment not found');
  const [payment] = await db.select().from(invoicePayments).where(and(eq(invoicePayments.id, paymentId), eq(invoicePayments.invoiceId, invoiceId)));
  if (!payment) throw new PaymentError(404, 'Payment not found');
  return payment;
};

export const attachReceipt = async (invoiceId, paymentId, file) => {
  const payment = await findPayment(invoiceId, paymentId);
  if (payment.kind !== 'payment') throw new PaymentError(400, 'Receipts belong to payments, not refunds.');
  if (!file?.buffer?.length) throw new PaymentError(400, 'Choose a photo or PDF of the receipt to upload.');

  const kind = sniff(file.buffer);
  if (!kind || !NAME_OK.test(file.originalname ?? '')) throw new PaymentError(400, 'The receipt must be an image or PDF (JPG, PNG, GIF, WebP or PDF).');

  const filename = `receipt-${Date.now()}-${crypto.randomBytes(8).toString('hex')}${kind.ext}`;
  fs.writeFileSync(path.join(uploadsDir, filename), file.buffer);
  try {
    await db.update(invoicePayments).set({ receiptFilename: filename, receiptOriginalName: path.basename(file.originalname), receiptUploadedAt: new Date() }).where(eq(invoicePayments.id, paymentId));
  } catch (error) {
    removeFile(filename);
    throw error;
  }
  removeFile(payment.receiptFilename);
};

export const receiptFile = async (invoiceId, paymentId) => {
  const payment = await findPayment(invoiceId, paymentId);
  const file = payment.receiptFilename && path.join(uploadsDir, path.basename(payment.receiptFilename));
  if (!file || !fs.existsSync(file)) throw new PaymentError(404, 'This payment has no receipt.');
  return { file, type: typeOfStored(payment.receiptFilename), name: payment.receiptOriginalName ?? 'receipt' };
};

export const removeReceipt = async (invoiceId, paymentId) => {
  const payment = await findPayment(invoiceId, paymentId);
  if (!payment.receiptFilename) throw new PaymentError(404, 'This payment has no receipt.');
  await db.update(invoicePayments).set({ receiptFilename: null, receiptOriginalName: null, receiptUploadedAt: null }).where(eq(invoicePayments.id, paymentId));
  removeFile(payment.receiptFilename);
};
