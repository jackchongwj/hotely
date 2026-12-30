import { Bone, SkeletonList, SkeletonParagraph, SkeletonRegion } from '../common/Skeleton';
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { XIcon, LinkIcon, DownloadIcon, SendIcon, BanIcon, PlusIcon, CheckCircleIcon, AlertTriangleIcon, Undo2Icon } from 'lucide-react';
import {
  invoiceApi, paymentApi, Invoice, InvoiceStatus, InvoicePayment, PaymentMethod, Guest, DepositSummary, PendingApprovalError,
} from '../../services/api';
import { toastSuccess, toastError, reportError } from '../../lib/toast';
import useEscapeKey from '../../hooks/useEscapeKey';
import { useAuth } from '../../context/AuthContext';
import { useCurrency } from '../../context/CurrencyContext';
import ReceiptControl from './ReceiptControl';
import PayLinkPanel from './PayLinkPanel';
import CardHoldsPanel from './CardHoldsPanel';

const METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Cash',
  card: 'Card',
  wallet: 'Mobile wallet',
  bank_transfer: 'Bank transfer',
  online: 'Online',
  ota: 'Prepaid by platform',
  other: 'Other',
};

const STATUS_CONFIG: Record<InvoiceStatus, { label: string; cls: string }> = {
  draft:   { label: 'Draft',   cls: 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300' },
  sent:    { label: 'Sent',    cls: 'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-300' },
  partial: { label: 'Partial', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300' },
  paid:    { label: 'Paid',    cls: 'bg-green-100 text-green-800 dark:bg-green-900/50 dark:text-green-300' },
  void:    { label: 'Void',    cls: 'bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-300' },
};

const formatAmount = (n: number, sym: string) =>
  `${sym}${Number(n).toLocaleString('en-MY', { minimumFractionDigits: 2 })}`;

/** What the slip or gateway told us about a payment, in one short line. */
const paymentDetail = (p: InvoicePayment) => {
  const parts: string[] = [];
  if (p.method === 'card') parts.push([p.cardBrand, p.cardLast4 && `····${p.cardLast4}`].filter(Boolean).join(' '));
  if (p.method === 'wallet' && p.walletType) parts.push(p.walletType);
  if (p.approvalCode) parts.push(`code ${p.approvalCode}`);
  if (p.reference) parts.push(p.reference);
  return parts.filter(Boolean).join(' · ');
};

interface Props {
  reservationId: string;
  onClose: () => void;
}

const InvoiceModal = ({ reservationId, onClose }: Props) => {
  const { symbol } = useCurrency();
  const fmt = (n: number) => formatAmount(n, symbol);
  const { user } = useAuth();
  const isAdmin = user?.role === 'Administrator';

  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [deposit, setDeposit] = useState<DepositSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [sending,   setSending]   = useState(false);
  const [voiding,   setVoiding]   = useState(false);
  const navigate = useNavigate();
  const toPayment = (mode?: 'deposit' | 'link') => navigate(`/finance/billing/${reservationId}/pay${mode ? `?mode=${mode}` : ''}`);

  const [refunding, setRefunding] = useState<{ id: string; amount: string; reason: string } | null>(null);
  const [refundBusy, setRefundBusy] = useState(false);

  useEscapeKey(true, onClose);

  const loadDeposit = () => paymentApi.deposit(reservationId).then(setDeposit).catch(() => setDeposit(null));

  useEffect(() => {
    invoiceApi.getOrCreate(reservationId)
      .then(({ invoice }) => setInvoice(invoice))
      .catch(() => toastError('Failed to load invoice'))
      .finally(() => setLoading(false));
    loadDeposit();
  }, [reservationId]);

  const update = (next: Invoice) => { setInvoice(next); loadDeposit(); };

  const handleSend = async () => {
    if (!invoice) return;
    setSending(true);
    try {
      const { invoice: updated } = await invoiceApi.send(invoice._id);
      setInvoice(updated);
      toastSuccess('Invoice sent to guest');
    } catch (err: any) {
      toastError(err.message ?? 'Send failed');
    } finally {
      setSending(false);
    }
  };

  const handleVoid = async () => {
    if (!invoice) return;
    setVoiding(true);
    try {
      const { invoice: updated } = await invoiceApi.void(invoice._id);
      setInvoice(updated);
      toastSuccess('Invoice voided');
    } catch (err: any) {
      toastError(err.message ?? 'Void failed');
    } finally {
      setVoiding(false);
    }
  };

  const refundableOf = (p: InvoicePayment) => {
    if (!invoice || p.kind !== 'payment' || p.method === 'ota') return 0;
    const refunded = invoice.payments.filter(r => r.kind === 'refund' && r.refundOfId === p._id).reduce((sum, r) => sum + r.amount, 0);
    return Math.round((p.amount - refunded) * 100) / 100;
  };

  const handleRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoice || !refunding) return;
    setRefundBusy(true);
    try {
      const { invoice: updated, onlineRefundNeeded } = await invoiceApi.refund(invoice._id, { paymentId: refunding.id, amount: parseFloat(refunding.amount), reason: refunding.reason });
      update(updated);
      setRefunding(null);
      toastSuccess(onlineRefundNeeded ? 'Refund recorded. Return the money from the gateway dashboard too.' : 'Refund recorded');
    } catch (err) {
      if (err instanceof PendingApprovalError) setRefunding(null);
      reportError(err);
    } finally {
      setRefundBusy(false);
    }
  };

  const guest = invoice ? (typeof invoice.guestId === 'object' && invoice.guestId ? invoice.guestId as Guest : null) : null;
  const canPayMore = invoice && invoice.status !== 'paid' && invoice.status !== 'void';
  const canVoid    = invoice && isAdmin && invoice.status !== 'paid' && invoice.status !== 'void';
  const statusCfg  = invoice ? STATUS_CONFIG[invoice.status] : null;
  const depositDue = deposit && deposit.outstanding > 0 && canPayMore ? deposit.outstanding : 0;

  return (
    <div className="t-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-xl max-h-[92vh] flex flex-col">

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b dark:border-gray-700 shrink-0">
          <div className="flex items-center gap-3">
            <h3 className="text-base font-semibold text-gray-800 dark:text-white">
              {invoice ? invoice.invoiceNumber : 'Invoice'}
            </h3>
            {statusCfg && (
              <span className={`text-xs font-medium px-2.5 py-0.5 rounded-full ${statusCfg.cls}`}>
                {statusCfg.label}
              </span>
            )}
          </div>
          <button onClick={onClose} aria-label="Close" className="p-1 text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-200">
            <XIcon className="w-5 h-5" />
          </button>
        </div>

        {loading ? (
          <SkeletonRegion label="Loading invoice" className="flex-1 p-6 space-y-5">
            <div className="flex justify-between"><Bone className="h-5 w-40" /><Bone className="h-5 w-24" /></div>
            <SkeletonParagraph lines={2} />
            <SkeletonList n={4} lead={false} trail={false} />
            <Bone className="h-20 w-1/3 ml-auto" />
          </SkeletonRegion>
        ) : !invoice ? (
          <div className="flex-1 flex items-center justify-center py-16 text-sm text-red-500">Failed to load invoice</div>
        ) : (
          <>
            <div className="overflow-y-auto scrollbar-hide flex-1 px-6 py-4 space-y-5">

              {/* Guest + dates */}
              <div className="flex items-start justify-between text-sm">
                <div>
                  <p className="font-medium text-gray-800 dark:text-white">
                    {guest ? `${guest.firstName} ${guest.lastName}` : '—'}
                  </p>
                  {guest?.email && <p className="text-xs text-gray-600 dark:text-gray-400">{guest.email}</p>}
                </div>
                <div className="text-right text-xs text-gray-600 dark:text-gray-400 space-y-0.5">
                  <p>Issued: {new Date(invoice.createdAt).toLocaleDateString('en-MY')}</p>
                  {invoice.dueDate && <p>Due: {new Date(invoice.dueDate).toLocaleDateString('en-MY')}</p>}
                </div>
              </div>

              {/* Line items */}
              <div>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-xs text-gray-600 dark:text-gray-400 border-b dark:border-gray-700">
                      <th className="text-left pb-2 font-medium">Description</th>
                      <th className="text-right pb-2 font-medium w-12">Qty</th>
                      <th className="text-right pb-2 font-medium w-24">Unit</th>
                      <th className="text-right pb-2 font-medium w-24">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                    {invoice.lineItems.map((item, i) => (
                      <tr key={i}>
                        <td className="py-2 text-gray-700 dark:text-gray-300">{item.description}</td>
                        <td className="py-2 text-right text-gray-600 dark:text-gray-400">{item.quantity}</td>
                        <td className="py-2 text-right text-gray-600 dark:text-gray-400">{fmt(item.unitPrice)}</td>
                        <td className="py-2 text-right font-medium text-gray-800 dark:text-gray-200">{fmt(item.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Totals */}
              <div className="space-y-1 border-t dark:border-gray-700 pt-3">
                {[
                  ['Subtotal', fmt(invoice.subtotal)],
                  ...(invoice.taxRate > 0 ? [[`Tax (${invoice.taxRate}%)`, fmt(invoice.taxAmount)]] : []),
                  ...((invoice.sstRate ?? 0) > 0 ? [[`SST (${invoice.sstRate}%)`, fmt(invoice.sstAmount ?? 0)]] : []),
                  ...((invoice.tourismTaxAmount ?? 0) > 0 ? [[`Tourism tax (${fmt(invoice.tourismTaxRate ?? 0)}/night)`, fmt(invoice.tourismTaxAmount ?? 0)]] : []),
                ].map(([l, v]) => (
                  <div key={l} className="flex justify-between text-sm text-gray-600 dark:text-gray-400">
                    <span>{l}</span><span>{v}</span>
                  </div>
                ))}
                <div className="flex justify-between text-base font-semibold text-gray-800 dark:text-white border-t dark:border-gray-700 pt-2 mt-2">
                  <span>Total</span><span>{fmt(invoice.total)}</span>
                </div>
                {invoice.amountPaid > 0 && (
                  <>
                    <div className="flex justify-between text-sm text-green-600 dark:text-green-400">
                      <span>Amount Paid</span><span>({fmt(invoice.amountPaid)})</span>
                    </div>
                    <div className="flex justify-between text-base font-bold border-t dark:border-gray-700 pt-2 mt-1 text-gray-800 dark:text-white">
                      <span>Balance Due</span>
                      <span className={invoice.balance <= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}>
                        {fmt(invoice.balance)}
                      </span>
                    </div>
                  </>
                )}
              </div>

              {/* Deposit */}
              {deposit && deposit.required > 0 && (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 px-3 py-2 text-sm">
                  <div>
                    <p className="font-medium text-amber-800 dark:text-amber-300">
                      Deposit {deposit.outstanding > 0 ? 'due' : 'received'}: {fmt(deposit.outstanding > 0 ? deposit.outstanding : deposit.paid)}
                    </p>
                    <p className="text-xs text-amber-700/80 dark:text-amber-300/70">
                      {deposit.type === 'fixed' ? 'Fixed deposit' : `${deposit.percent}% of the room charge`} ({fmt(deposit.required)}). Refunded in full if cancelled {deposit.refundDays}+ days before arrival.
                    </p>
                  </div>
                  {depositDue > 0 && (
                    <button onClick={() => toPayment('deposit')} className="shrink-0 px-3 py-1.5 text-xs font-medium bg-amber-600 hover:bg-amber-700 text-white rounded-md">Pay deposit</button>
                  )}
                </div>
              )}

              {/* Payment history */}
              {invoice.payments.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-gray-600 dark:text-gray-400 uppercase tracking-wider mb-2">Payment History</p>
                  <div className="space-y-2">
                    {invoice.payments.map(p => {
                      const refund = p.kind === 'refund';
                      const left = refundableOf(p);
                      const detail = paymentDetail(p);
                      return (
                        <div key={p._id} className="bg-gray-50 dark:bg-gray-700/50 rounded-lg px-3 py-2">
                          <div className="flex items-center justify-between text-sm">
                            <div className="flex items-center gap-2 min-w-0">
                              {refund
                                ? <Undo2Icon className="w-3.5 h-3.5 text-amber-500 shrink-0" aria-hidden />
                                : <CheckCircleIcon className="w-3.5 h-3.5 text-green-500 shrink-0" aria-hidden />}
                              <div className="min-w-0">
                                <span className="font-medium text-gray-700 dark:text-gray-300">
                                  {p.method === 'ota' && p.otaName ? `Prepaid by ${p.otaName}` : METHOD_LABELS[p.method] ?? p.method}{refund && ' refund'}
                                </span>
                                {p.isDeposit && !refund && <span className="ml-1.5 text-xs font-medium text-amber-600 dark:text-amber-400">deposit</span>}
                                {detail && <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{detail}</p>}
                                {p.method === 'ota' && <p className="text-xs text-gray-500 dark:text-gray-400">{p.payoutStatus === 'received' ? `Payout received${p.payoutReference ? ` (${p.payoutReference})` : ''}` : `Waiting for ${p.otaName} to pay the hotel`}</p>}
                              </div>
                            </div>
                            <div className="text-right shrink-0 pl-3">
                              <p className={`font-medium ${refund ? 'text-amber-600 dark:text-amber-400' : 'text-gray-800 dark:text-gray-200'}`}>{refund && '−'}{fmt(p.amount)}</p>
                              <p className="text-xs text-gray-500 dark:text-gray-400">{new Date(p.paidAt).toLocaleDateString('en-MY')}</p>
                            </div>
                          </div>
                          {!refund && <ReceiptControl invoice={invoice} payment={p} isAdmin={isAdmin} onChange={update} />}
                          {left > 0 && invoice.status !== 'void' && refunding?.id !== p._id && (
                            <button onClick={() => setRefunding({ id: p._id, amount: left.toFixed(2), reason: '' })} className="mt-1 text-xs font-medium text-gray-600 dark:text-gray-400 hover:text-amber-600 hover:underline">Refund…</button>
                          )}
                          {refunding?.id === p._id && (
                            <form onSubmit={handleRefund} className="mt-2 grid grid-cols-[7rem_1fr_auto_auto] items-end gap-2">
                              <div>
                                <label className="block text-xs text-gray-600 dark:text-gray-400 mb-1" htmlFor="refund-amount">Amount</label>
                                <input id="refund-amount" type="number" min="0.01" step="0.01" max={left} required value={refunding.amount}
                                  onChange={e => setRefunding({ ...refunding, amount: e.target.value })}
                                  className="block w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md py-1.5 px-2 text-sm" />
                              </div>
                              <div>
                                <label className="block text-xs text-gray-600 dark:text-gray-400 mb-1" htmlFor="refund-reason">Reason</label>
                                <input id="refund-reason" required value={refunding.reason} placeholder="Required"
                                  onChange={e => setRefunding({ ...refunding, reason: e.target.value })}
                                  className="block w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md py-1.5 px-2 text-sm" />
                              </div>
                              <button type="button" onClick={() => setRefunding(null)} className="px-2 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md text-gray-700 dark:text-gray-300">Cancel</button>
                              <button type="submit" disabled={refundBusy} className="px-3 py-1.5 text-sm font-medium bg-amber-600 hover:bg-amber-700 text-white rounded-md disabled:opacity-60">Refund</button>
                            </form>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Pay by link, card holds */}
              {invoice.status !== 'void' && (
                <PayLinkPanel invoice={invoice} onChange={loadDeposit} />
              )}
              {invoice.status !== 'void' && <CardHoldsPanel reservationId={reservationId} onCaptured={update} />}

              {/* Paid confirmation */}
              {invoice.status === 'paid' && (
                <div className="flex items-center gap-2 p-3 bg-green-50 dark:bg-green-900/20 rounded-lg border border-green-200 dark:border-green-800">
                  <CheckCircleIcon className="w-5 h-5 text-green-600 dark:text-green-400 shrink-0" />
                  <p className="text-sm font-medium text-green-700 dark:text-green-400">Invoice fully paid</p>
                </div>
              )}

              {/* Void warning */}
              {invoice.status === 'void' && (
                <div className="flex items-center gap-2 p-3 bg-red-50 dark:bg-red-900/20 rounded-lg border border-red-200 dark:border-red-800">
                  <AlertTriangleIcon className="w-5 h-5 text-red-500 shrink-0" />
                  <p className="text-sm text-red-600 dark:text-red-400">This invoice has been voided</p>
                </div>
              )}

            </div>

            {/* Footer actions */}
            <div className="flex items-center justify-between px-6 py-4 border-t dark:border-gray-700 shrink-0 flex-wrap gap-2">
              <div className="flex gap-2">
                {canPayMore && (
                  <button onClick={() => toPayment()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-md">
                    <PlusIcon className="w-4 h-4" />Pay Now
                  </button>
                )}
                {canPayMore && (
                  <button onClick={() => toPayment('link')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium border border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300 rounded-md hover:bg-blue-50 dark:hover:bg-blue-900/20">
                    <LinkIcon className="w-4 h-4" />Send pay link
                  </button>
                )}
                {canVoid && (
                  <button onClick={handleVoid} disabled={voiding}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-sm border border-red-300 dark:border-red-700 text-red-600 dark:text-red-400 rounded-md hover:bg-red-50 dark:hover:bg-red-900/20 disabled:opacity-60">
                    <BanIcon className="w-4 h-4" />{voiding ? 'Voiding…' : 'Void'}
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                {guest?.email && (
                  <button onClick={handleSend} disabled={sending}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded-md hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-60">
                    <SendIcon className="w-4 h-4" />{sending ? 'Sending…' : invoice.sentAt ? 'Resend' : 'Send'}
                  </button>
                )}
                {!window.__HOTELY_DEMO__ && <a
                  href={invoiceApi.pdfUrl(invoice._id)}
                  download={`${invoice.invoiceNumber}.pdf`}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded-md hover:bg-gray-50 dark:hover:bg-gray-700"
                >
                  <DownloadIcon className="w-4 h-4" />PDF
                </a>}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default InvoiceModal;
