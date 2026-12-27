export const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;
export const RECEIPT_ACCEPT = 'image/jpeg,image/png,image/gif,image/webp,application/pdf';

const NAME_OK = /\.(jpe?g|png|gif|webp|pdf)$/i;

/** Why a chosen file can't be a receipt, or null. The server checks again; this just saves a round trip. */
export const receiptProblem = (file: File): string | null => {
  if (!NAME_OK.test(file.name)) return 'Choose a JPG, PNG, GIF, WebP or PDF file.';
  if (file.size > MAX_RECEIPT_BYTES) return `That file is ${(file.size / 1024 / 1024).toFixed(1)} MB. Receipts can be at most 5 MB.`;
  return null;
};
