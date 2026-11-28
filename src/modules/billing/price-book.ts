import { SettingModel } from './billing.model.js';

/** What companies pay in: rupees in India (UPI, cards, netbanking), dollars everywhere else (cards). */
export const CURRENCIES = ['USD', 'INR'] as const;
export type Currency = (typeof CURRENCIES)[number];
/** Plans and payments made before rupee prices have no currency: they are in dollars. */
export const DEFAULT_CURRENCY: Currency = 'USD';

/** Everything a company can pay for. */
export const PRICE_ITEMS = ['verified-monthly', 'verified-yearly', 'sponsor-monthly', 'company-post'] as const;
export type PriceItem = (typeof PRICE_ITEMS)[number];

/** Each item's price in each currency, GST included, in the smallest unit (cents, paise). */
export type Prices = Record<PriceItem, Record<Currency, number>>;

/** Used until the admin saves prices, and for any value that is missing or broken. */
export const DEFAULT_PRICES: Prices = {
  'verified-monthly': { USD: 600, INR: 52_000 },
  'verified-yearly': { USD: 5_900, INR: 499_900 },
  'sponsor-monthly': { USD: 2_900, INR: 245_000 },
  'company-post': { USD: 100, INR: 8_500 },
};

/** At least $1 or ₹1, at most $100,000 or ₹1,00,00,000. */
export const PRICE_LIMITS: Record<Currency, { min: number; max: number }> = {
  USD: { min: 100, max: 10_000_000 },
  INR: { min: 100, max: 1_000_000_000 },
};

export interface PriceChange {
  at: Date;
  by: string;
  item: PriceItem;
  currency: Currency;
  from: number;
  to: number;
}

const PRICES_KEY = 'billing.prices';
/** Dollar prices the admin saved before rupee prices could be set. */
const LEGACY_USD_KEY = 'billing.planPrices';
const HISTORY_KEY = 'billing.priceChanges';
const HISTORY_SIZE = 30;
/** Checkouts and pages read prices often; a save clears this at once, other processes catch up within it. */
const CACHE_MS = 30_000;

const valid = (value: unknown, currency: Currency): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= PRICE_LIMITS[currency].min && value <= PRICE_LIMITS[currency].max;

/** Saved values over the defaults, one price at a time, so one bad value never breaks the rest. */
export function mergePrices(saved: unknown, legacyUsd?: unknown): Prices {
  const stored = (saved && typeof saved === 'object' ? saved : {}) as Partial<Record<PriceItem, Partial<Record<Currency, unknown>>>>;
  const legacy = (legacyUsd && typeof legacyUsd === 'object' ? legacyUsd : {}) as Partial<Record<PriceItem, unknown>>;
  const out = {} as Prices;
  for (const item of PRICE_ITEMS) {
    out[item] = { ...DEFAULT_PRICES[item] };
    const legacyValue = legacy[item];
    if (valid(legacyValue, 'USD')) out[item].USD = legacyValue;
    for (const currency of CURRENCIES) {
      const value = stored[item]?.[currency];
      if (valid(value, currency)) out[item][currency] = value;
    }
  }
  return out;
}

/**
 * The one place prices come from: the admin Plan and prices page saves them, and the
 * website, checkout, reminders and invoices read them. If the database cannot be read,
 * the last known prices (or the defaults) are used, so checkout never stops over it.
 */
export class PriceBook {
  private cached: { prices: Prices; until: number } | null = null;

  constructor(private readonly log: (message: string, error: unknown) => void = (message, error) => console.error(message, error)) {}

  async get(): Promise<Prices> {
    if (this.cached && this.cached.until > Date.now()) return this.cached.prices;
    try {
      const rows = await SettingModel.find({ _id: { $in: [PRICES_KEY, LEGACY_USD_KEY] } }).lean<Array<{ _id: string; value?: unknown }>>();
      const prices = mergePrices(rows.find((row) => row._id === PRICES_KEY)?.value, rows.find((row) => row._id === LEGACY_USD_KEY)?.value);
      this.cached = { prices, until: Date.now() + CACHE_MS };
      return prices;
    } catch (error) {
      this.log('Reading prices failed; using the last known ones', error);
      return this.cached?.prices ?? DEFAULT_PRICES;
    }
  }

  async price(item: PriceItem, currency: Currency): Promise<number> {
    return (await this.get())[item][currency];
  }

  /** Saves every price and notes each one that changed, newest first. */
  async save(prices: Prices, by: string): Promise<PriceChange[]> {
    this.cached = null;
    const before = await this.get();
    const next = mergePrices(prices);
    const at = new Date();
    const changes: PriceChange[] = [];
    for (const item of PRICE_ITEMS) {
      for (const currency of CURRENCIES) {
        if (before[item][currency] !== next[item][currency]) changes.push({ at, by, item, currency, from: before[item][currency], to: next[item][currency] });
      }
    }
    await SettingModel.updateOne({ _id: PRICES_KEY }, { $set: { value: next } }, { upsert: true });
    if (changes.length) {
      await SettingModel.updateOne(
        { _id: HISTORY_KEY },
        { $push: { value: { $each: changes, $position: 0, $slice: HISTORY_SIZE } } },
        { upsert: true },
      );
    }
    this.cached = { prices: next, until: Date.now() + CACHE_MS };
    return changes;
  }

  async history(): Promise<PriceChange[]> {
    const row = await SettingModel.findById(HISTORY_KEY).lean<{ value?: PriceChange[] }>();
    return Array.isArray(row?.value) ? row.value : [];
  }
}
