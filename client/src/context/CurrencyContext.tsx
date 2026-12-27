import { createContext, useContext, useEffect, useSyncExternalStore, ReactNode } from 'react';
import { hotelSettingsApi } from '../services/api';
import { formatMoney, getCurrencySymbol, setCurrencySymbol, subscribeCurrency } from '../lib/money';

interface Currency {
  symbol: string;
  /** Whole amounts print without decimals; `fixed` always prints two. */
  money: (amount: number, fixed?: boolean) => string;
}

const CurrencyContext = createContext<Currency>({ symbol: getCurrencySymbol(), money: formatMoney });

export const CurrencyProvider = ({ children }: { children: ReactNode }) => {
  const symbol = useSyncExternalStore(subscribeCurrency, getCurrencySymbol);

  useEffect(() => {
    hotelSettingsApi.get()
      .then(({ settings }) => setCurrencySymbol(settings.currencySymbol))
      .catch(() => { /* keep the default symbol */ });
  }, []);

  // A new `money` function each time the symbol changes, so every consumer re-renders with it.
  const value: Currency = { symbol, money: (amount, fixed) => formatMoney(amount, fixed) };
  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
};

export const useCurrency = () => useContext(CurrencyContext);
