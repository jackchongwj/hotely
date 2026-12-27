// The hotel's currency symbol lives here so code outside React (dialogs, helpers) formats money the same way as
// the pages. CurrencyProvider loads it from Hotel Settings, and saving settings updates it straight away.
const DEFAULT_SYMBOL = '$';

let symbol = DEFAULT_SYMBOL;
const listeners = new Set<() => void>();

export const getCurrencySymbol = () => symbol;

export const setCurrencySymbol = (next: string) => {
  if (!next || next === symbol) return;
  symbol = next;
  listeners.forEach((notify) => notify());
};

export const subscribeCurrency = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

/** Whole amounts print without decimals; `fixed` always prints two. */
export const formatMoney = (amount: number, fixed = false) => {
  const decimals = fixed || !Number.isInteger(amount) ? 2 : 0;
  return `${symbol}${Number(amount).toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
};
