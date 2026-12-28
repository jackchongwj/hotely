import { eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { hotelSettings } from '../db/schema.js';
import { toClient } from '../utils/serialize.js';

const db = getDb();

export const getHotelSettings = async (req, res) => {
  try {
    let [settings] = await db.select().from(hotelSettings).limit(1);
    if (!settings) {
      [settings] = await db.insert(hotelSettings).values({}).returning();
    }
    res.json({ settings: toClient(settings) });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// The columns the settings form owns. Anything else in the request (the row id, the email sender, which has its
// own validated endpoint) is ignored rather than written.
const EDITABLE = [
  'name', 'address', 'phone', 'email', 'website', 'checkInTime', 'checkOutTime',
  'taxRate', 'sstRate', 'tourismTaxPerNight', 'currency', 'currencySymbol', 'taxId', 'eInvoiceClassification',
  'bankName', 'bankAccountName', 'bankAccountNumber',
  'depositType', 'depositPercent', 'depositFixed', 'depositRefundDays',
];
const editable = (body) => Object.fromEntries(EDITABLE.filter((key) => body?.[key] !== undefined).map((key) => [key, body[key]]));

const invalidTaxRates = (body) => {
  const { taxRate, sstRate, tourismTaxPerNight } = body;
  for (const [label, value] of [['Tax rate', taxRate], ['SST rate', sstRate]]) {
    if (value !== undefined && !(Number.isFinite(Number(value)) && value !== '' && Number(value) >= 0 && Number(value) <= 100)) return `${label} must be between 0 and 100.`;
  }
  if (tourismTaxPerNight !== undefined && !(Number.isFinite(Number(tourismTaxPerNight)) && tourismTaxPerNight !== '' && Number(tourismTaxPerNight) >= 0)) return 'Tourism tax per night must be 0 or more.';
  return null;
};

const invalidDeposit = (body) => {
  const { depositType, depositPercent, depositFixed, depositRefundDays } = body ?? {};
  if (depositType !== undefined && !['percent', 'fixed'].includes(depositType)) return 'Deposit type must be a percentage or a fixed amount.';
  if (depositFixed !== undefined && !(Number(depositFixed) >= 0)) return 'Fixed deposit must be 0 or more.';
  if (depositPercent !== undefined && !(Number(depositPercent) >= 0 && Number(depositPercent) <= 100)) return 'Deposit percentage must be between 0 and 100.';
  if (depositRefundDays !== undefined && !(Number.isInteger(Number(depositRefundDays)) && Number(depositRefundDays) >= 0)) return 'Refund cut-off must be a whole number of days, 0 or more.';
  return null;
};

const invalidTaxDetails = (body) => {
  const { taxId, eInvoiceClassification } = body ?? {};
  if (taxId !== undefined && !/^[A-Za-z0-9-]{0,20}$/.test(String(taxId))) return 'The tax identification number can have letters, digits and hyphens only, up to 20 characters.';
  if (eInvoiceClassification !== undefined && !/^[A-Za-z0-9]{0,10}$/.test(String(eInvoiceClassification))) return 'The e-invoice classification code can have letters and digits only, up to 10 characters.';
  return null;
};

const trimmed = (body) => {
  const out = editable(body);
  for (const key of ['taxId', 'eInvoiceClassification']) if (typeof out[key] === 'string') out[key] = out[key].trim();
  return out;
};

export const updateHotelSettings = async (req, res) => {
  try {
    const values = trimmed(req.body);
    const problem = invalidDeposit(values) ?? invalidTaxRates(values) ?? invalidTaxDetails(values);
    if (problem) return res.status(400).json({ message: problem });
    if (Object.keys(values).length === 0) return res.status(400).json({ message: 'Nothing to save.' });
    let [settings] = await db.select().from(hotelSettings).limit(1);
    if (!settings) {
      [settings] = await db.insert(hotelSettings).values(values).returning();
    } else {
      [settings] = await db.update(hotelSettings).set(values).where(eq(hotelSettings.id, settings.id)).returning();
    }
    res.json({ message: 'Settings updated', settings: toClient(settings) });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};
