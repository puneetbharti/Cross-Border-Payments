// Rate history: every bank's TT buying rate and the ECB reference rate,
// kept over time so the page can chart how they moved. Stored in the same
// SQLite file as the cache (data/cache.sqlite), in their own tables.
//
// A bank's rate is recorded once per published rate sheet (its published_at),
// however often it's fetched; a bank that doesn't print a date gets at most
// one point per hour of fetching. Reads return one point per bank per India
// calendar day: the last rate of that day.

import type Database from "better-sqlite3";
import type { FetchLike } from "./types";

export interface BankRateObservation {
  bankId: string;
  rate: number;
  publishedAt: string | null;
  fetchedAt: string;
}

export interface DailyRate {
  date: string; // YYYY-MM-DD, India calendar day for banks; ECB date for the benchmark
  rate: number;
}

export interface RateHistory {
  benchmark: DailyRate[];
  banks: Record<string, DailyRate[]>;
  // When the first bank rate was recorded, or null if none yet.
  collectingSince: string | null;
}

const IST_OFFSET_MS = 330 * 60 * 1000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const ready = new WeakSet<Database.Database>();

function ensureTables(db: Database.Database): void {
  if (ready.has(db)) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS bank_rate_history (
      bank_id TEXT NOT NULL,
      observed_key TEXT NOT NULL,
      day TEXT NOT NULL,
      observed_ms INTEGER NOT NULL,
      rate REAL NOT NULL,
      published_at TEXT,
      fetched_at TEXT NOT NULL,
      PRIMARY KEY (bank_id, observed_key)
    );
    CREATE INDEX IF NOT EXISTS bank_rate_history_day ON bank_rate_history (day);
    CREATE TABLE IF NOT EXISTS benchmark_history (
      date TEXT PRIMARY KEY,
      rate REAL NOT NULL
    );
  `);
  ready.add(db);
}

const isRate = (r: number) => Number.isFinite(r) && r > 0;

function istDay(iso: string): string {
  if (DATE_ONLY.test(iso)) return iso;
  return new Date(Date.parse(iso) + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function recordBankRate(db: Database.Database, obs: BankRateObservation): void {
  if (!isRate(obs.rate)) return;
  ensureTables(db);
  const observedAt = obs.publishedAt ?? obs.fetchedAt;
  const observedMs = Date.parse(observedAt);
  if (!Number.isFinite(observedMs)) return;
  // Without a printed date, bucket by the hour it was fetched.
  const key = obs.publishedAt ?? `fetched:${obs.fetchedAt.slice(0, 13)}`;
  db.prepare(
    `INSERT OR IGNORE INTO bank_rate_history
       (bank_id, observed_key, day, observed_ms, rate, published_at, fetched_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(obs.bankId, key, istDay(observedAt), observedMs, obs.rate, obs.publishedAt, obs.fetchedAt);
}

export function recordBenchmark(db: Database.Database, point: DailyRate): void {
  if (!isRate(point.rate) || !DATE_ONLY.test(point.date)) return;
  ensureTables(db);
  db.prepare(
    "INSERT INTO benchmark_history (date, rate) VALUES (?, ?) ON CONFLICT(date) DO UPDATE SET rate = excluded.rate"
  ).run(point.date, point.rate);
}

export function getRateHistory(db: Database.Database, opts: { sinceDate: string }): RateHistory {
  ensureTables(db);
  const benchmark = db
    .prepare("SELECT date, rate FROM benchmark_history WHERE date >= ? ORDER BY date")
    .all(opts.sinceDate) as DailyRate[];

  const rows = db
    .prepare(
      `SELECT bank_id, day, rate FROM bank_rate_history
       WHERE day >= ? ORDER BY bank_id, day, observed_ms, fetched_at`
    )
    .all(opts.sinceDate) as { bank_id: string; day: string; rate: number }[];

  const banks: Record<string, DailyRate[]> = {};
  for (const row of rows) {
    const series = (banks[row.bank_id] ??= []);
    const last = series[series.length - 1];
    // Rows are in time order, so a later row for the same day replaces it.
    if (last && last.date === row.day) last.rate = row.rate;
    else series.push({ date: row.day, rate: row.rate });
  }

  const first = db.prepare("SELECT MIN(fetched_at) AS t FROM bank_rate_history").get() as { t: string | null };
  return { benchmark, banks, collectingSince: first.t };
}

export interface Snapshot {
  benchmark: { rate: number; asOf: string; stale: boolean };
  quotes: {
    quote: { provider_id: string; quoted_rate: number; published_at?: string | null; fetched_at: string };
    stale: boolean;
  }[];
}

// Records one round of fetched rates. Stale entries are old copies served
// when a fetch failed: recording them would invent a data point for today.
// Never throws: history is a side record and must not break a comparison.
export function recordSnapshot(db: Database.Database, snap: Snapshot): void {
  try {
    if (!snap.benchmark.stale) recordBenchmark(db, { date: snap.benchmark.asOf, rate: snap.benchmark.rate });
    for (const { quote, stale } of snap.quotes) {
      if (stale) continue;
      recordBankRate(db, {
        bankId: quote.provider_id,
        rate: quote.quoted_rate,
        publishedAt: quote.published_at ?? null,
        fetchedAt: quote.fetched_at,
      });
    }
  } catch (err) {
    console.error("rateHistory.recordSnapshot failed", err);
  }
}

// Past ECB reference rates can be fetched after the fact (bank card rates
// can't), so the benchmark line can start full while bank lines fill in.
export async function backfillBenchmark(
  db: Database.Database,
  opts: { fromDate: string; toDate: string; fetchFn: FetchLike }
): Promise<number> {
  const url = `https://api.frankfurter.dev/v1/${opts.fromDate}..${opts.toDate}?from=EUR&to=INR`;
  const res = await opts.fetchFn(url);
  if (!res.ok) throw new Error("benchmark history fetch failed with non-ok response");
  const body = await res.json();
  const rates: Record<string, { INR?: unknown }> = body?.rates ?? {};
  let n = 0;
  for (const [date, r] of Object.entries(rates)) {
    if (typeof r?.INR === "number" && isRate(r.INR) && DATE_ONLY.test(date)) {
      recordBenchmark(db, { date, rate: r.INR });
      n++;
    }
  }
  return n;
}
