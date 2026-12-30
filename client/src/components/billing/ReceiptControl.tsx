import React, { useRef, useState } from 'react';
import { PaperclipIcon, FileTextIcon } from 'lucide-react';
import { invoiceApi, Invoice, InvoicePayment } from '../../services/api';
import { toastSuccess, toastError } from '../../lib/toast';
import { confirm as confirmDialog } from '../../lib/confirm';
import { RECEIPT_ACCEPT, receiptProblem } from './receipts';

interface Props {
  invoice: Invoice;
  payment: InvoicePayment;
  isAdmin: boolean;
  onChange: (invoice: Invoice) => void;
}

const quiet = 'text-xs font-medium text-gray-600 dark:text-gray-400 hover:text-blue-600 hover:underline disabled:opacity-60';

/** The receipt or slip kept with one payment: view it, add it, swap it, and (administrators) remove it. */
const ReceiptControl = ({ invoice, payment, isAdmin, onChange }: Props) => {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const { receipt } = payment;

  const pick = async (file: File | undefined) => {
    if (input.current) input.current.value = '';
    if (!file) return;
    const problem = receiptProblem(file);
    if (problem) return toastError(problem);
    setBusy(true);
    try {
      const { invoice: updated } = await invoiceApi.uploadReceipt(invoice._id, payment._id, file);
      onChange(updated);
      toastSuccess('Receipt saved');
    } catch (err) { toastError(err instanceof Error ? err.message : 'The receipt was not saved'); } finally { setBusy(false); }
  };

  const remove = async () => {
    if (!(await confirmDialog('Remove this receipt? The file is deleted and cannot be recovered.'))) return;
    setBusy(true);
    try { onChange((await invoiceApi.deleteReceipt(invoice._id, payment._id)).invoice); toastSuccess('Receipt removed'); }
    catch (err) { toastError(err instanceof Error ? err.message : 'The receipt was not removed'); } finally { setBusy(false); }
  };

  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
      {receipt ? (
        <>
          <a href={receipt.url ?? invoiceApi.receiptUrl(invoice._id, payment._id)} target="_blank" rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline min-w-0">
            <FileTextIcon className="h-3 w-3 shrink-0" aria-hidden /><span className="truncate max-w-[12rem]">{receipt.originalName}</span>
          </a>
          <button type="button" className={quiet} disabled={busy} onClick={() => input.current?.click()}>Replace</button>
          {isAdmin && <button type="button" className={quiet} disabled={busy} onClick={remove}>Remove</button>}
        </>
      ) : (
        <button type="button" className={`${quiet} inline-flex items-center gap-1`} disabled={busy} onClick={() => input.current?.click()}>
          <PaperclipIcon className="h-3 w-3" aria-hidden />{busy ? 'Uploading…' : 'Attach receipt'}
        </button>
      )}
      <input ref={input} type="file" accept={RECEIPT_ACCEPT} className="sr-only" aria-label={`Receipt file for payment ${payment._id}`}
        onChange={(e: React.ChangeEvent<HTMLInputElement>) => pick(e.target.files?.[0])} />
    </div>
  );
};

export default ReceiptControl;
