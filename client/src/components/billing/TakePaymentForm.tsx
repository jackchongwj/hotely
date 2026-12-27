import React, { useState } from 'react';
import { BanknoteIcon, CreditCardIcon, SmartphoneIcon, LandmarkIcon, EllipsisIcon } from 'lucide-react';
import { invoiceApi, Invoice, DeskPaymentMethod, DeskPaymentInput, PendingApprovalError } from '../../services/api';
import { toastSuccess, reportError } from '../../lib/toast';
import { useCurrency } from '../../context/CurrencyContext';

const CHANNELS: { value: DeskPaymentMethod; label: string; icon: React.ElementType }[] = [
  { value: 'cash',          label: 'Cash',          icon: BanknoteIcon },
  { value: 'card',          label: 'Card',          icon: CreditCardIcon },
  { value: 'wallet',        label: 'Mobile wallet', icon: SmartphoneIcon },
  { value: 'bank_transfer', label: 'Bank transfer', icon: LandmarkIcon },
  { value: 'other',         label: 'Other',         icon: EllipsisIcon },
];

const CARD_BRANDS = ['Visa', 'Mastercard', 'American Express', 'JCB', 'UnionPay', 'Diners Club', 'Discover', 'Other'];
const WALLETS = ['Apple Pay', 'Google Pay', 'Samsung Pay', 'Other wallet'];

const label = 'block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1';
const field = 'block w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md py-2 px-3 text-sm';

interface Props {
  invoice: Invoice;
  /** A deposit is still due: offers the "this is the deposit" tick box. */
  deposit?: { outstanding: number } | null;
  /** Open as a deposit payment (amount and tick box preset) rather than a payment toward the balance. */
  asDeposit?: boolean;
  onPaid: (invoice: Invoice) => void;
  onCancel: () => void;
}

/** Records a payment taken at the desk. Card and wallet payments are charged on the hotel's own terminal; this logs the slip. */
const TakePaymentForm = ({ invoice, deposit, asDeposit = false, onPaid, onCancel }: Props) => {
  const { money } = useCurrency();
  const [method, setMethod] = useState<DeskPaymentMethod>('cash');
  const [amount, setAmount] = useState((asDeposit && deposit ? deposit.outstanding : invoice.balance).toFixed(2));
  const [isDeposit, setIsDeposit] = useState(asDeposit && Boolean(deposit));
  const [reference, setReference] = useState('');
  const [cardBrand, setCardBrand] = useState(CARD_BRANDS[0]);
  const [cardLast4, setCardLast4] = useState('');
  const [walletType, setWalletType] = useState(WALLETS[0]);
  const [approvalCode, setApprovalCode] = useState('');
  const [saving, setSaving] = useState(false);

  const needsApproval = method === 'card' || method === 'wallet';
  const value = parseFloat(amount);
  const ready = value > 0 && (!needsApproval || approvalCode.trim() !== '') && (method !== 'card' || cardLast4 === '' || /^\d{4}$/.test(cardLast4));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    const data: DeskPaymentInput = { method, amount: value, isDeposit };
    if (method === 'card') Object.assign(data, { cardBrand, cardLast4, approvalCode: approvalCode.trim() });
    if (method === 'wallet') Object.assign(data, { walletType, approvalCode: approvalCode.trim() });
    if (method === 'bank_transfer' || method === 'cash' || method === 'other') data.reference = reference;

    setSaving(true);
    try {
      const { invoice: updated } = await invoiceApi.recordPayment(invoice._id, data);
      toastSuccess(updated.status === 'paid' ? 'Invoice fully paid!' : `${isDeposit ? 'Deposit' : 'Payment'} of ${money(value, true)} recorded`);
      onPaid(updated);
    } catch (err) {
      if (err instanceof PendingApprovalError) onCancel();
      reportError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="border dark:border-gray-700 rounded-lg p-4 space-y-4 bg-blue-50/40 dark:bg-blue-900/10">
      <p className="text-sm font-semibold text-gray-700 dark:text-gray-300">Take payment</p>

      <div role="radiogroup" aria-label="Payment method" className="grid grid-cols-5 gap-1.5">
        {CHANNELS.map(({ value: v, label: text, icon: Icon }) => (
          <button
            key={v} type="button" role="radio" aria-checked={method === v}
            onClick={() => setMethod(v)}
            className={`flex flex-col items-center gap-1 rounded-md border px-1 py-2 text-[11px] font-medium leading-tight transition-colors ${
              method === v
                ? 'border-blue-600 bg-blue-600 text-white'
                : 'border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700'
            }`}
          >
            <Icon className="h-4 w-4" aria-hidden />
            <span>{text}</span>
          </button>
        ))}
      </div>

      {needsApproval && (
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Charge {method === 'wallet' ? 'the wallet' : 'the card'} on the hotel's terminal first, then enter what the slip shows.
        </p>
      )}

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={label} htmlFor="pay-amount">Amount</label>
          <input id="pay-amount" type="number" min="0.01" step="0.01" max={invoice.balance} className={field}
            value={amount} onChange={e => setAmount(e.target.value)} required />
        </div>

        {method === 'card' && (
          <>
            <div>
              <label className={label} htmlFor="pay-brand">Card</label>
              <select id="pay-brand" className={field} value={cardBrand} onChange={e => setCardBrand(e.target.value)}>
                {CARD_BRANDS.map(b => <option key={b}>{b}</option>)}
              </select>
            </div>
            <div>
              <label className={label} htmlFor="pay-last4">Last 4 digits</label>
              <input id="pay-last4" inputMode="numeric" maxLength={4} className={field} placeholder="4242"
                value={cardLast4} onChange={e => setCardLast4(e.target.value.replace(/\D/g, ''))} />
            </div>
          </>
        )}

        {method === 'wallet' && (
          <div>
            <label className={label} htmlFor="pay-wallet">Wallet</label>
            <select id="pay-wallet" className={field} value={walletType} onChange={e => setWalletType(e.target.value)}>
              {WALLETS.map(w => <option key={w}>{w}</option>)}
            </select>
          </div>
        )}

        {needsApproval && (
          <div className={method === 'card' ? 'col-span-2' : ''}>
            <label className={label} htmlFor="pay-approval">Approval code</label>
            <input id="pay-approval" className={field} placeholder="From the terminal slip" required
              value={approvalCode} onChange={e => setApprovalCode(e.target.value)} />
          </div>
        )}

        {!needsApproval && (
          <div>
            <label className={label} htmlFor="pay-ref">{method === 'bank_transfer' ? 'Transfer reference' : 'Notes'}</label>
            <input id="pay-ref" className={field} placeholder="Optional" value={reference} onChange={e => setReference(e.target.value)} />
          </div>
        )}
      </div>

      {deposit && (
        <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
          <input type="checkbox" checked={isDeposit} onChange={e => setIsDeposit(e.target.checked)} />
          This is the booking deposit
        </label>
      )}

      <div className="flex gap-2 pt-1">
        <button type="button" onClick={onCancel}
          className="px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md text-gray-700 dark:text-gray-300">
          Cancel
        </button>
        <button type="submit" disabled={saving || !ready}
          className="flex-1 py-1.5 text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-md disabled:opacity-60">
          {saving ? 'Recording…' : `Record ${money(value > 0 ? value : 0, true)}`}
        </button>
      </div>
    </form>
  );
};

export default TakePaymentForm;
