import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { hotelSettingsApi } from '../services/api';

// Matches the default currency in Hotel Settings until the saved one loads.
const DEFAULT_SYMBOL = '$';

interface Currency {
  symbol: string;
  /** Whole amounts print without decimals; `fixed` always prints two. */
  money: (amount: number, fixed?: boolean) => string;
}

const CurrencyContext = createContext<Currency>({ symbol: DEFAULT_SYMBOL, money: (n) => `${DEFAULT_SYMBOL}${n}` });

export const CurrencyProvider = ({ children }: { children: ReactNode }) => {
  const [symbol, setSymbol] = useState(DEFAULT_SYMBOL);

  useEffect(() => {
    hotelSettingsApi.get()
      .then(({ settings }) => { if (settings.currencySymbol) setSymbol(settings.currencySymbol); })
      .catch(() => { /* keep the default symbol */ });
  }, []);

  const money = (amount: number, fixed = false) => {
    const decimals = fixed || !Number.isInteger(amount) ? 2 : 0;
    return `${symbol}${Number(amount).toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
  };

  return <CurrencyContext.Provider value={{ symbol, money }}>{children}</CurrencyContext.Provider>;
};

export const useCurrency = () => useContext(CurrencyContext);
