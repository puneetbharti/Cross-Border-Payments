import type { Quote } from "./types";
import { htmlToText } from "./fetch/extractText";
import type { DownloadSpec } from "./fetch/download";
import { checkIdentity } from "./fetch/verify";

// Moved to lib/fetch/extractText.ts; re-exported for existing imports.
export { htmlToText, extractPdfText } from "./fetch/extractText";

// One bank's officially published EUR→INR card rate. Most publish a daily
// PDF; some publish the same table as an HTML page instead. Either way the
// document is reduced to plain text, and the bank's own parsers read the EUR
// TT-buying rate (what an inward remittance is converted at) and the
// "rates as of" stamp from it.
// As a DownloadSpec it also carries the hosts it may be downloaded from
// (url, format, allowedHosts, fetchTimeoutMs).
export interface RateSource extends DownloadSpec {
  bankId: string;
  // The bank's own name as printed in its document: a page without it (a
  // captcha, an error page, someone else's file) is rejected.
  identity: RegExp;
  // The bank's published inward-remittance handling fee in INR, or null when
  // the bank doesn't publish one — null is shown as "not published", never
  // silently treated as a confirmed zero.
  inwardFeeInr: number | null;
  amountTierInr: { min: number; max: number | null };
  // Some banks cap their card rates in USD ("up to USD 25,000 or
  // equivalent"); converted per quote using the same document's USD rate.
  maxUsd?: number;
  parseUsd?: (text: string) => number | null;
  parse: (text: string) => number | null;
  parseDate: (text: string) => string | null;
}

/** @deprecated kept for existing imports; every source is a RateSource. */
export type PdfSource = RateSource;

// Fetches the raw bytes of a source document (PDF or HTML). Production
// uses secureSourceFetch (lib/fetch/sourceFetcher.ts).
export interface PdfFetchLike {
  (source: RateSource): Promise<ArrayBuffer>;
}

export interface PdfTextExtractor {
  (data: ArrayBuffer): Promise<string>;
}

// ---------- text helpers ----------

// First number after a pattern; `column` picks the nth number (1-based).
function numberAfter(text: string, label: RegExp, column = 1): number | null {
  const sep = String.raw`[\s|]+`;
  const nums = Array.from({ length: column }, () => String.raw`([\d.]+)`).join(sep);
  const match = text.match(new RegExp(label.source + sep + nums, label.flags));
  return match ? parseFloat(match[column]) : null;
}

// Builds an IST ISO-8601 timestamp, the date alone if no time is given, or
// null for an impossible calendar date (31/02 must not roll into March).
function istTimestamp(
  day: string, month: string, year: string,
  hour?: string, minute?: string, second?: string, meridiem?: string
): string | null {
  const d = Number(day), m = Number(month), y = Number(year);
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;

  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${year}-${pad(m)}-${pad(d)}`;
  if (hour === undefined || minute === undefined) return date;

  let h = Number(hour);
  if (meridiem) {
    if (h < 1 || h > 12) return date;
    h = (h % 12) + (meridiem.toUpperCase() === "PM" ? 12 : 0);
  }
  const min = Number(minute), sec = second === undefined ? 0 : Number(second);
  if (h > 23 || min > 59 || sec > 59) return date;
  return `${date}T${pad(h)}:${pad(min)}:${pad(sec)}+05:30`;
}

const SEP = String.raw`[\s|]*`;
const DMY = (s: string) => String.raw`(\d{1,2})${s}(\d{1,2})${s}(\d{4})`;
const HM = String.raw`(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*(AM|PM)?`;

// HDFC "DATE: 16/10/2026 TIME: 12:22:26 PM" (also 11-12-2026);
// SBI "Date 17-10-2026" / "Time 9:37 AM". Day first, IST.
const PUBLISHED_AT_PATTERN = new RegExp(String.raw`\bDATE:?\s*${DMY("[/-]")}(?:\s+TIME:?\s*${HM})?`, "i");

export function parsePublishedAt(text: string): string | null {
  const m = text.match(PUBLISHED_AT_PATTERN);
  return m ? istTimestamp(m[1], m[2], m[3], m[4], m[5], m[6], m[7]) : null;
}

function dateParser(pattern: RegExp, order: "date-time" | "time-date" = "date-time") {
  return (text: string): string | null => {
    const m = text.match(pattern);
    if (!m) return null;
    return order === "date-time"
      ? istTimestamp(m[1], m[2], m[3], m[4], m[5], m[6], m[7])
      : istTimestamp(m[5], m[6], m[7], m[1], m[2], m[3], m[4]);
  };
}

// ---------- per-bank sources ----------

export const HDFC_SOURCE: RateSource = {
  bankId: "hdfc",
  allowedHosts: ["www.hdfc.bank.in"],
  identity: /HDFC Bank/i, // PDF prints "HDFC BANK"
  url: "https://www.hdfc.bank.in/content/dam/hdfcbankpws/in/en/personal-banking/discover-products/interest-rates/hdfc-bank-treasury-forex-card-rates.pdf",
  format: "pdf",
  inwardFeeInr: 0,
  amountTierInr: { min: 0, max: 2_000_000 },
  // Columns: Cash Buy, Cash Sell, Bills Buy, Bills Sell, TT Buy (5th) …
  parse: (text) => numberAfter(text, /Euro\s+EUR/i, 5),
  parseDate: parsePublishedAt,
};

export const SBI_SOURCE: RateSource = {
  bankId: "sbi",
  allowedHosts: ["sbi.bank.in"],
  identity: /State Bank of India/i, // unconfirmed: SBI returns 404 to us
  url: "https://sbi.bank.in/documents/16012/1400784/FOREX_CARD_RATES.pdf",
  format: "pdf",
  inwardFeeInr: 59,
  amountTierInr: { min: 1_000_000, max: 2_000_000 },
  parse: (text) => numberAfter(text, /EURO\s+EUR\/INR/i), // TT Buy is first
  parseDate: parsePublishedAt,
};

// "Last updated on: 11-12-2026 02:54:52 PM"; columns start with TT Buying.
// Card rates apply "up to USD 25,000 or equivalent".
export const ICICI_SOURCE: RateSource = {
  bankId: "icici",
  allowedHosts: ["www.icici.bank.in"],
  identity: /ICICI Bank/i,
  url: "https://www.icici.bank.in/business-banking/global-markets/forex/forex-card-rates",
  format: "html",
  inwardFeeInr: null,
  amountTierInr: { min: 0, max: null },
  maxUsd: 25_000,
  parseUsd: (text) => numberAfter(text, /United States Dollar \(USD\)/i),
  parse: (text) => numberAfter(text, /Euro \(EUR\)/i),
  parseDate: dateParser(new RegExp(String.raw`Last updated on:?${SEP}${DMY("-")}${SEP}${HM}`, "i")),
};

// "As on 11-12-2026"; rows are "CODE | DESCRIPTION | TT Buy | …". The page
// also has deposit tables mentioning EURO, hence matching code + name.
export const INDUSIND_SOURCE: RateSource = {
  bankId: "indusind",
  allowedHosts: ["www.indusind.bank.in"],
  identity: /IndusInd Bank/i,
  url: "https://www.indusind.bank.in/in/en/personal/rates.html",
  format: "html",
  inwardFeeInr: null,
  amountTierInr: { min: 0, max: null },
  maxUsd: 25_000,
  parseUsd: (text) => numberAfter(text, /\|\s*USD\s*\|\s*U\.?\s?S\.? DOLLARS?/i), // live: "U.S. DOLLARS"
  parse: (text) => numberAfter(text, /\|\s*EUR\s*\|\s*EURO/i),
  parseDate: dateParser(new RegExp(String.raw`As on\s+${DMY("-")}`, "i")),
};

// "CARD RATES - 11.12.2026 updated at 10.20 AM"; columns: TT Buy first.
export const IOB_SOURCE: RateSource = {
  bankId: "iob",
  allowedHosts: ["www.iob.bank.in"],
  identity: /Indian Overseas Bank/i,
  url: "https://www.iob.bank.in/en/forex",
  format: "html",
  inwardFeeInr: null,
  amountTierInr: { min: 0, max: null },
  parse: (text) => numberAfter(text, /\|\s*EUR(?=\s*\|)/),
  parseDate: dateParser(new RegExp(String.raw`CARD RATES${SEP}-?${SEP}${DMY("\\.")}${SEP}updated at${SEP}${HM}`, "i")),
  fetchTimeoutMs: 15_000,
};

// "Card Rates at 09:00 AM 11.12.2026" (time first). Columns are TTSell,
// BillSell, TTBuy — TT Buy is the THIRD number, so the header order is
// checked before reading it rather than assumed.
const BOB_HEADER = /Currency\s*\|\s*TTSell\s*\|\s*BillSell\s*\|\s*TTBuy\b/i;
export const BOB_SOURCE: RateSource = {
  bankId: "bob",
  allowedHosts: ["bankofbaroda.bank.in"],
  identity: /Bank of Baroda/i, // since 14 Dec 2026 automated requests get a captcha page, which this rejects
  url: "https://bankofbaroda.bank.in/business-banking/treasury/forex-card-rates",
  format: "html",
  inwardFeeInr: null,
  amountTierInr: { min: 0, max: null },
  parse: (text) => (BOB_HEADER.test(text) ? numberAfter(text, /\|\s*EUR(?=\s*\|)/, 3) : null),
  parseDate: dateParser(new RegExp(String.raw`Card Rates at\s+${HM}\s+${DMY("\\.")}`, "i"), "time-date"),
  fetchTimeoutMs: 30_000, // slow server: 4–23 s per fetch in testing
};

// PDF linked from pnb.bank.in as the daily forex rates download.
// "Card Rate dated 11/12/2026 04:00PM"; in each row TT BUY is the first
// number (the extracted header labels come out scrambled; checked against
// the rendered sheet).
export const PNB_SOURCE: RateSource = {
  bankId: "pnb",
  allowedHosts: ["pnb.bank.in"],
  identity: /Punjab National Bank/i,
  url: "https://pnb.bank.in/downloadprocess.aspx?fid=A+rrvZeJc+PIaxfEqVTIQQ==",
  format: "pdf",
  inwardFeeInr: null,
  amountTierInr: { min: 0, max: null },
  parse: (text) => numberAfter(text, /\d+\s+EUR/),
  parseDate: dateParser(new RegExp(String.raw`Card Rate dated\s+${DMY("/")}\s+${HM}`, "i")),
  fetchTimeoutMs: 30_000, // slow server: 4–23 s per fetch in testing
};

// "DATE : 11/Dec/26" (month name, two-digit year, no time). Selling columns
// come first — TT/DDS, BILL — then buying TT/CHQ, so TT buying is the THIRD
// number; the header order is checked before reading it.
const CANARA_HEADER = /CURRENCY\s*\|\s*TT\/DDS\s*\|\s*BILL\s*\|\s*TT\/CHQ\b/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
export const CANARA_SOURCE: RateSource = {
  bankId: "canara",
  allowedHosts: ["www.canarabank.bank.in"],
  identity: /Canara Bank/i,
  url: "https://www.canarabank.bank.in/pages/forex-card-rates",
  format: "html",
  inwardFeeInr: null,
  amountTierInr: { min: 0, max: null },
  parse: (text) => (CANARA_HEADER.test(text) ? numberAfter(text, /EUR\/INR/, 3) : null),
  parseDate: (text) => {
    const m = text.match(/DATE\s*:\s*(\d{1,2})\/([A-Za-z]{3})\/(\d{2}|\d{4})\b/);
    if (!m) return null;
    const month = MONTHS.indexOf(m[2].toLowerCase()) + 1;
    if (month === 0) return null;
    const year = m[3].length === 2 ? `20${m[3]}` : m[3];
    return istTimestamp(m[1], String(month), year);
  },
};

export const BANK_SOURCES: RateSource[] = [
  HDFC_SOURCE,
  SBI_SOURCE,
  ICICI_SOURCE,
  INDUSIND_SOURCE,
  IOB_SOURCE,
  BOB_SOURCE,
  PNB_SOURCE,
  CANARA_SOURCE,
];

// ---------- quote construction ----------

function isValidRate(rate: number | null | undefined): rate is number {
  return rate !== null && rate !== undefined && Number.isFinite(rate) && rate > 0;
}

// Reads a bank's rate document: checks it is really the bank's, then finds
// the EUR TT-buying rate, the USD rate where the bank caps in USD, and the
// date printed on the sheet. Throws if any of them is missing.
export async function readRateDocument(
  source: RateSource,
  bytes: Uint8Array,
  extractText: PdfTextExtractor
): Promise<{ rate: number; usdRate: number | null; publishedAt: string | null }> {
  const text =
    source.format === "html"
      ? htmlToText(new TextDecoder().decode(bytes))
      : await extractText(bytes.slice().buffer as ArrayBuffer);
  checkIdentity(text, source.identity);

  const rate = source.parse(text);
  if (!isValidRate(rate)) {
    throw new Error(`could not find a valid rate row for ${source.bankId}`);
  }
  let usdRate: number | null = null;
  if (source.maxUsd !== undefined) {
    const usd = source.parseUsd?.(text);
    if (!isValidRate(usd)) {
      // Dropping the cap would present the card rate as valid for any amount.
      throw new Error(`could not find the USD rate needed for ${source.bankId}'s USD ${source.maxUsd} limit`);
    }
    usdRate = usd;
  }
  return { rate, usdRate, publishedAt: source.parseDate(text) };
}

// The Quote the cost engine works with, from a bank's reading and its
// source definition (inward fee, amount limits, USD cap).
export function buildQuote(
  source: RateSource,
  reading: { rate: number; usdRate: number | null; publishedAt: string | null; fetchedAt: string },
  benchmarkRate: number
): Quote {
  const ttBuyingRateInr = reading.rate;
  let maxInr = source.amountTierInr.max;
  if (source.maxUsd !== undefined) {
    if (!isValidRate(reading.usdRate)) {
      // Dropping the cap would present the card rate as valid for any amount.
      throw new Error(`no USD rate for ${source.bankId}'s USD ${source.maxUsd} limit`);
    }
    const usdCapInr = source.maxUsd * reading.usdRate;
    maxInr = maxInr === null ? usdCapInr : Math.min(maxInr, usdCapInr);
  }

  const fxSpreadBps = ((benchmarkRate - ttBuyingRateInr) / benchmarkRate) * 10000;

  return {
    provider_id: source.bankId,
    corridor: { from_currency: "EUR", to_currency: "INR" },
    amount_tier: {
      min: source.amountTierInr.min / ttBuyingRateInr,
      max: maxInr !== null ? maxInr / ttBuyingRateInr : null,
    },
    fee_model: "flat",
    flat_fee: source.inwardFeeInr !== null ? source.inwardFeeInr / ttBuyingRateInr : null,
    percentage_fee_bps: null,
    fee_min: null,
    fee_max: null,
    fx_spread_bps: fxSpreadBps,
    quoted_rate: ttBuyingRateInr,
    eligibility: null,
    provenance: source.format === "html" ? "official_webpage" : "official_document",
    published_at: reading.publishedAt,
    fetched_at: reading.fetchedAt,
  };
}

export async function fetchBankQuote(
  source: RateSource,
  benchmarkRate: number,
  deps: { fetchPdf: PdfFetchLike; extractText: PdfTextExtractor; nowIso: () => string }
): Promise<Quote> {
  const bytes = new Uint8Array(await deps.fetchPdf(source));
  const reading = await readRateDocument(source, bytes, deps.extractText);
  return buildQuote(source, { ...reading, fetchedAt: deps.nowIso() }, benchmarkRate);
}
