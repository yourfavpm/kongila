/**
 * Currency, and the rate a figure was converted at.
 *
 * What was there: `/api/exchange-rate` fetched a live rate, and on any
 * failure fell back to a hardcoded table where NGN was 1600. That part is
 * defensible. What was not: it then wrote the fallback into the cache with
 * `fetchedAt: new Date()`, so an invented rate was stored as if it had just
 * been fetched and served for the next twenty-four hours with no sign that
 * anything had gone wrong. A caller could not tell a real rate from 1600.
 *
 * Worse, nothing recorded the rate used. A payout converted to naira in
 * March and queried in June showed June's rate against March's money, so
 * the figures never reconciled and nobody could say what had actually been
 * paid.
 *
 * Two rules here:
 *
 *   1. A rate always carries its source. `live` came from the provider,
 *      `cached` came from a provider response that is still fresh,
 *      `fallback` is a built-in guess and is labelled as one.
 *   2. A money record stores the rate it used, at the moment it used it.
 *      Converting again later is how a record changes value on its own.
 *
 * This file imports nothing, so it can be tested on its own.
 */

export type RateSource = 'live' | 'cached' | 'fallback' | 'same_currency';

export interface Rate {
  base: string;
  target: string;
  rate: number;
  source: RateSource;
  /** When the provider produced it, not when we last touched it. */
  fetchedAt: string;
  /** True when this is a built-in guess rather than a real rate. */
  isEstimate: boolean;
  /** Something to show a person when the number cannot be trusted. */
  warning: string | null;
}

/**
 * Last-resort rates.
 *
 * Deliberately not treated as current. They exist so a page renders rather
 * than crashes, and every one of them is returned flagged as an estimate.
 */
export const FALLBACK_RATES: Record<string, number> = {
  USD: 1, EUR: 0.92, GBP: 0.79, CAD: 1.37, AUD: 1.49,
  NGN: 1600, KES: 129, GHS: 12.4, ZAR: 18.5
};

/** How long a fetched rate stays usable. */
export const RATE_TTL_MS = 12 * 60 * 60 * 1000;

export function normaliseCurrency(code?: string | null): string {
  return String(code || 'USD').trim().toUpperCase();
}

export function isSupportedCurrency(code?: string | null): boolean {
  return normaliseCurrency(code) in FALLBACK_RATES;
}

export interface CacheEntry {
  rates: Record<string, number>;
  /** When the provider produced these. A fallback never gets one. */
  fetchedAt: string;
  source: 'live' | 'fallback';
}

/** Whether a cached provider response is still worth serving. */
export function cacheIsFresh(entry: CacheEntry | undefined, now: number = Date.now()): boolean {
  if (!entry) return false;
  // A fallback is never fresh. Caching it as if it were is the bug.
  if (entry.source === 'fallback') return false;
  const age = now - new Date(entry.fetchedAt).getTime();
  return Number.isFinite(age) && age >= 0 && age < RATE_TTL_MS;
}

/**
 * Builds the answer, labelled with where the number came from.
 */
export function resolveRate(
  base: string,
  target: string,
  entry: CacheEntry | undefined,
  now: number = Date.now()
): Rate {
  const from = normaliseCurrency(base);
  const to = normaliseCurrency(target);
  const stamp = new Date(now).toISOString();

  if (from === to) {
    return {
      base: from, target: to, rate: 1, source: 'same_currency',
      fetchedAt: stamp, isEstimate: false, warning: null
    };
  }

  if (entry && entry.source === 'live' && typeof entry.rates[to] === 'number') {
    const fresh = cacheIsFresh(entry, now);
    return {
      base: from,
      target: to,
      rate: entry.rates[to],
      source: fresh ? 'cached' : 'live',
      fetchedAt: entry.fetchedAt,
      isEstimate: false,
      warning: fresh ? null : 'This rate is more than twelve hours old.'
    };
  }

  const fallback = FALLBACK_RATES[to];
  if (typeof fallback !== 'number') {
    return {
      base: from, target: to, rate: 1, source: 'fallback',
      fetchedAt: stamp, isEstimate: true,
      warning: `No rate is available for ${to}. Showing the amount unconverted.`
    };
  }

  return {
    base: from, target: to, rate: fallback, source: 'fallback',
    fetchedAt: stamp, isEstimate: true,
    warning: `Live rates are unavailable, so this uses a stored estimate of `
           + `${fallback} ${to} to 1 ${from}. Do not use it to settle a payment.`
  };
}

// ─── Money with a rate attached ──────────────────────────────────────────────

/** What gets stored on an invoice or a payout. */
export interface MoneyRecord {
  /** The amount in the currency the contract is denominated in. */
  amount: number;
  currency: string;
  /** The same amount in USD, which is what every report sums. */
  amountUsd: number;
  /** Units of `currency` per 1 USD at the moment this was written. */
  usdRate: number;
  rateSource: RateSource;
  rateFetchedAt: string;
}

function round(amount: number): number {
  return Math.round((Number(amount) + Number.EPSILON) * 100) / 100;
}

/**
 * Pins an amount to the rate in force when it was recorded.
 *
 * Everything reports in USD, so that is what is stored alongside the
 * original. Re-deriving it later from whatever today's rate happens to be
 * is what made the same payout worth different amounts on different days.
 */
export function recordMoney(amount: number, currency: string, rate: Rate): MoneyRecord {
  const code = normaliseCurrency(currency);
  const value = Number(amount) || 0;

  // `rate` is USD to the target. An amount already in USD needs no
  // conversion; an amount in another currency is divided back.
  const usdRate = code === 'USD' ? 1 : (rate.target === code ? rate.rate : 1);

  return {
    amount: round(value),
    currency: code,
    amountUsd: round(code === 'USD' ? value : value / usdRate),
    usdRate,
    rateSource: code === 'USD' ? 'same_currency' : rate.source,
    rateFetchedAt: rate.fetchedAt
  };
}

/** Converts for display only. Never for a figure that gets stored. */
export function convert(amountUsd: number, rate: Rate): number {
  return round((Number(amountUsd) || 0) * rate.rate);
}

/**
 * Formats an amount, saying so when the conversion is a guess.
 *
 * A number on a finance screen that might be wrong by any margin should not
 * look identical to one that is right.
 */
export function formatMoney(
  amount: number,
  currency: string,
  options: { estimate?: boolean } = {}
): string {
  const code = normaliseCurrency(currency);
  let text: string;

  try {
    text = new Intl.NumberFormat('en-US', {
      style: 'currency', currency: code, maximumFractionDigits: 2
    }).format(Number(amount) || 0);
  } catch {
    text = `${code} ${(Number(amount) || 0).toFixed(2)}`;
  }

  return options.estimate ? `${text} (estimated)` : text;
}

// ═══════════════════════════════════════════════════════════════════════════
// Every currency, for a picker
//
// FALLBACK_RATES above is nine currencies, and it exists so a conversion has
// something to fall back on rather than crash. It is not the set of
// currencies a client may be paying in. A budget stated in dirhams, rupees
// or zloty had to be entered as one of five options on the intake form,
// which means the number recorded was never the number agreed.
//
// This list is ISO 4217 as the world actually trades it: the active codes,
// their names and their symbols. Being on this list means "a client may
// state a budget in it", not "Kongila holds a live rate for it" — those are
// different questions and conflating them is why the picker was five
// options long.
// ═══════════════════════════════════════════════════════════════════════════

export interface CurrencyChoice {
  code: string;
  name: string;
  symbol: string;
  /** Kongila's own working currencies, shown first. */
  common: boolean;
}

const COMMON_CODES = new Set(['USD', 'NGN', 'GBP', 'EUR', 'CAD', 'AUD', 'KES', 'GHS', 'ZAR']);

const CURRENCY_TABLE: Array<[string, string, string]> = [
  ['AED', 'UAE Dirham', 'د.إ'], ['AFN', 'Afghan Afghani', '؋'], ['ALL', 'Albanian Lek', 'L'],
  ['AMD', 'Armenian Dram', '֏'], ['ANG', 'Netherlands Antillean Guilder', 'ƒ'],
  ['AOA', 'Angolan Kwanza', 'Kz'], ['ARS', 'Argentine Peso', '$'], ['AUD', 'Australian Dollar', 'A$'],
  ['AWG', 'Aruban Florin', 'ƒ'], ['AZN', 'Azerbaijani Manat', '₼'],
  ['BAM', 'Bosnia-Herzegovina Convertible Mark', 'KM'], ['BBD', 'Barbadian Dollar', '$'],
  ['BDT', 'Bangladeshi Taka', '৳'], ['BGN', 'Bulgarian Lev', 'лв'], ['BHD', 'Bahraini Dinar', '.د.ب'],
  ['BIF', 'Burundian Franc', 'FBu'], ['BMD', 'Bermudan Dollar', '$'], ['BND', 'Brunei Dollar', '$'],
  ['BOB', 'Bolivian Boliviano', 'Bs.'], ['BRL', 'Brazilian Real', 'R$'], ['BSD', 'Bahamian Dollar', '$'],
  ['BTN', 'Bhutanese Ngultrum', 'Nu.'], ['BWP', 'Botswanan Pula', 'P'], ['BYN', 'Belarusian Ruble', 'Br'],
  ['BZD', 'Belize Dollar', '$'], ['CAD', 'Canadian Dollar', 'C$'], ['CDF', 'Congolese Franc', 'FC'],
  ['CHF', 'Swiss Franc', 'CHF'], ['CLP', 'Chilean Peso', '$'], ['CNY', 'Chinese Yuan', '¥'],
  ['COP', 'Colombian Peso', '$'], ['CRC', 'Costa Rican Colón', '₡'], ['CUP', 'Cuban Peso', '$'],
  ['CVE', 'Cape Verdean Escudo', '$'], ['CZK', 'Czech Koruna', 'Kč'], ['DJF', 'Djiboutian Franc', 'Fdj'],
  ['DKK', 'Danish Krone', 'kr'], ['DOP', 'Dominican Peso', 'RD$'], ['DZD', 'Algerian Dinar', 'د.ج'],
  ['EGP', 'Egyptian Pound', 'E£'], ['ERN', 'Eritrean Nakfa', 'Nfk'], ['ETB', 'Ethiopian Birr', 'Br'],
  ['EUR', 'Euro', '€'], ['FJD', 'Fijian Dollar', '$'], ['FKP', 'Falkland Islands Pound', '£'],
  ['GBP', 'British Pound', '£'], ['GEL', 'Georgian Lari', '₾'], ['GHS', 'Ghanaian Cedi', '₵'],
  ['GIP', 'Gibraltar Pound', '£'], ['GMD', 'Gambian Dalasi', 'D'], ['GNF', 'Guinean Franc', 'FG'],
  ['GTQ', 'Guatemalan Quetzal', 'Q'], ['GYD', 'Guyanaese Dollar', '$'], ['HKD', 'Hong Kong Dollar', 'HK$'],
  ['HNL', 'Honduran Lempira', 'L'], ['HRK', 'Croatian Kuna', 'kn'], ['HTG', 'Haitian Gourde', 'G'],
  ['HUF', 'Hungarian Forint', 'Ft'], ['IDR', 'Indonesian Rupiah', 'Rp'], ['ILS', 'Israeli New Shekel', '₪'],
  ['INR', 'Indian Rupee', '₹'], ['IQD', 'Iraqi Dinar', 'ع.د'], ['IRR', 'Iranian Rial', '﷼'],
  ['ISK', 'Icelandic Króna', 'kr'], ['JMD', 'Jamaican Dollar', 'J$'], ['JOD', 'Jordanian Dinar', 'د.ا'],
  ['JPY', 'Japanese Yen', '¥'], ['KES', 'Kenyan Shilling', 'KSh'], ['KGS', 'Kyrgystani Som', 'с'],
  ['KHR', 'Cambodian Riel', '៛'], ['KMF', 'Comorian Franc', 'CF'], ['KRW', 'South Korean Won', '₩'],
  ['KWD', 'Kuwaiti Dinar', 'د.ك'], ['KYD', 'Cayman Islands Dollar', '$'], ['KZT', 'Kazakhstani Tenge', '₸'],
  ['LAK', 'Laotian Kip', '₭'], ['LBP', 'Lebanese Pound', 'ل.ل'], ['LKR', 'Sri Lankan Rupee', 'Rs'],
  ['LRD', 'Liberian Dollar', '$'], ['LSL', 'Lesotho Loti', 'L'], ['LYD', 'Libyan Dinar', 'ل.د'],
  ['MAD', 'Moroccan Dirham', 'د.م.'], ['MDL', 'Moldovan Leu', 'L'], ['MGA', 'Malagasy Ariary', 'Ar'],
  ['MKD', 'Macedonian Denar', 'ден'], ['MMK', 'Myanmar Kyat', 'K'], ['MNT', 'Mongolian Tugrik', '₮'],
  ['MOP', 'Macanese Pataca', 'MOP$'], ['MRU', 'Mauritanian Ouguiya', 'UM'], ['MUR', 'Mauritian Rupee', '₨'],
  ['MVR', 'Maldivian Rufiyaa', '.ރ'], ['MWK', 'Malawian Kwacha', 'MK'], ['MXN', 'Mexican Peso', '$'],
  ['MYR', 'Malaysian Ringgit', 'RM'], ['MZN', 'Mozambican Metical', 'MT'], ['NAD', 'Namibian Dollar', '$'],
  ['NGN', 'Nigerian Naira', '₦'], ['NIO', 'Nicaraguan Córdoba', 'C$'], ['NOK', 'Norwegian Krone', 'kr'],
  ['NPR', 'Nepalese Rupee', '₨'], ['NZD', 'New Zealand Dollar', 'NZ$'], ['OMR', 'Omani Rial', 'ر.ع.'],
  ['PAB', 'Panamanian Balboa', 'B/.'], ['PEN', 'Peruvian Sol', 'S/'], ['PGK', 'Papua New Guinean Kina', 'K'],
  ['PHP', 'Philippine Peso', '₱'], ['PKR', 'Pakistani Rupee', '₨'], ['PLN', 'Polish Zloty', 'zł'],
  ['PYG', 'Paraguayan Guarani', '₲'], ['QAR', 'Qatari Rial', 'ر.ق'], ['RON', 'Romanian Leu', 'lei'],
  ['RSD', 'Serbian Dinar', 'дин.'], ['RUB', 'Russian Ruble', '₽'], ['RWF', 'Rwandan Franc', 'FRw'],
  ['SAR', 'Saudi Riyal', 'ر.س'], ['SBD', 'Solomon Islands Dollar', '$'], ['SCR', 'Seychellois Rupee', '₨'],
  ['SDG', 'Sudanese Pound', 'ج.س.'], ['SEK', 'Swedish Krona', 'kr'], ['SGD', 'Singapore Dollar', 'S$'],
  ['SHP', 'Saint Helena Pound', '£'], ['SLE', 'Sierra Leonean Leone', 'Le'], ['SOS', 'Somali Shilling', 'Sh'],
  ['SRD', 'Surinamese Dollar', '$'], ['SSP', 'South Sudanese Pound', '£'], ['STN', 'São Tomé and Príncipe Dobra', 'Db'],
  ['SVC', 'Salvadoran Colón', '₡'], ['SYP', 'Syrian Pound', '£'], ['SZL', 'Swazi Lilangeni', 'L'],
  ['THB', 'Thai Baht', '฿'], ['TJS', 'Tajikistani Somoni', 'ЅМ'], ['TMT', 'Turkmenistani Manat', 'm'],
  ['TND', 'Tunisian Dinar', 'د.ت'], ['TOP', 'Tongan Paʻanga', 'T$'], ['TRY', 'Turkish Lira', '₺'],
  ['TTD', 'Trinidad and Tobago Dollar', 'TT$'], ['TWD', 'New Taiwan Dollar', 'NT$'],
  ['TZS', 'Tanzanian Shilling', 'TSh'], ['UAH', 'Ukrainian Hryvnia', '₴'], ['UGX', 'Ugandan Shilling', 'USh'],
  ['USD', 'US Dollar', '$'], ['UYU', 'Uruguayan Peso', '$U'], ['UZS', 'Uzbekistani Som', "so'm"],
  ['VES', 'Venezuelan Bolívar', 'Bs.'], ['VND', 'Vietnamese Dong', '₫'], ['VUV', 'Vanuatu Vatu', 'VT'],
  ['WST', 'Samoan Tala', 'T'], ['XAF', 'Central African CFA Franc', 'FCFA'],
  ['XCD', 'East Caribbean Dollar', '$'], ['XOF', 'West African CFA Franc', 'CFA'],
  ['XPF', 'CFP Franc', '₣'], ['YER', 'Yemeni Rial', '﷼'], ['ZAR', 'South African Rand', 'R'],
  ['ZMW', 'Zambian Kwacha', 'ZK'], ['ZWL', 'Zimbabwean Dollar', 'Z$']
];

export const ALL_CURRENCIES: ReadonlyArray<CurrencyChoice> = CURRENCY_TABLE
  .map(([code, name, symbol]) => ({ code, name, symbol, common: COMMON_CODES.has(code) }));

const BY_CODE = new Map(ALL_CURRENCIES.map(entry => [entry.code, entry]));

/** One currency, or undefined for a code that is not ISO 4217. */
export function currencyByCode(code?: string | null): CurrencyChoice | undefined {
  return BY_CODE.get(normaliseCurrency(code));
}

/**
 * The symbol for a code, falling back to the code itself.
 *
 * '₦ 450,000' reads as money. 'undefined 450,000' does not, which is what a
 * lookup against a nine-entry table produced for most of the world.
 */
export function currencySymbol(code?: string | null): string {
  return BY_CODE.get(normaliseCurrency(code))?.symbol || normaliseCurrency(code);
}

/**
 * Currencies matching what somebody typed, by code or by name.
 *
 * An empty query puts Kongila's working currencies first, so the field opens
 * on USD and NGN rather than on the Afghan Afghani.
 */
export function searchCurrencies(
  query: string,
  options: { limit?: number } = {}
): CurrencyChoice[] {
  const limit = options.limit ?? 60;
  const term = String(query || '').trim().toLowerCase();

  if (!term) {
    const common = ALL_CURRENCIES.filter(entry => entry.common);
    const rest = ALL_CURRENCIES.filter(entry => !entry.common);
    return [...common, ...rest].slice(0, limit);
  }

  const scored: Array<{ entry: CurrencyChoice; rank: number }> = [];
  for (const entry of ALL_CURRENCIES) {
    const code = entry.code.toLowerCase();
    const name = entry.name.toLowerCase();
    let rank: number;

    // Typing a code should find that code first. 'ngn' must not return
    // 'Congolese Franc' above 'Nigerian Naira'.
    if (code === term) rank = 0;
    else if (code.startsWith(term)) rank = 1;
    else if (name.startsWith(term)) rank = 2;
    else if (name.includes(term)) rank = 3;
    else continue;

    if (entry.common) rank -= 0.5;
    scored.push({ entry, rank });
  }

  scored.sort((a, b) => a.rank - b.rank || a.entry.code.localeCompare(b.entry.code));
  return scored.slice(0, limit).map(item => item.entry);
}
