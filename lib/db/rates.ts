// Accepted bank rates (one row per published rate sheet) and the ECB
// reference rate (one row per ECB date), plus the chart's history query.

import type { Db } from "./connection";

const IST_OFFSET_MS = 330 * 60 * 1000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function istDay(iso: string): string {
  if (DATE_ONLY.test(iso)) return iso;
  return new Date(Date.parse(iso) + IST_OFFSET_MS).toISOString().slice(0, 10);
}

// A sheet without a printed date is keyed by the UTC hour it was fetched,
// so it is recorded at most once an hour.
export function publishedKey(publishedAt: string | null, fetchedAt: string): string {
  return publishedAt ?? `fetched:${fetchedAt.slice(0, 13)}`;
}

export function assertRate(rate: number, what = "rate"): void {
  if (!Number.isFinite(rate) || rate <= 0) throw new RangeError(`${what} must be a positive number, got ${rate}`);
}

export interface BankRateInput {
  bankId: string;
  publishedAt: string | null;
  fetchedAt: string;
  rate: number;
  usdRate: number | null;
  benchmarkRate: number | null;
  documentSha: string | null;
  runId: number | null;
}

export interface BankRateRow extends BankRateInput {
  publishedKey: string;
  day: string;
  observedMs: number;
}

interface BankRateRecord {
  bank_id: string;
  published_key: string;
  published_at: string | null;
  day: string;
  observed_ms: number;
  rate: number;
  usd_rate: number | null;
  benchmark_rate: number | null;
  document_sha: string | null;
  run_id: number | null;
  fetched_at: string;
}

function toBankRateRow(r: BankRateRecord): BankRateRow {
  return {
    bankId: r.bank_id,
    publishedKey: r.published_key,
    publishedAt: r.published_at,
    day: r.day,
    observedMs: r.observed_ms,
    rate: r.rate,
    usdRate: r.usd_rate,
    benchmarkRate: r.benchmark_rate,
    documentSha: r.document_sha,
    runId: r.run_id,
    fetchedAt: r.fetched_at,
  };
}

export function insertBankRate(db: Db, r: BankRateInput): boolean {
  assertRate(r.rate);
  const observedAt = r.publishedAt ?? r.fetchedAt;
  const observedMs = Date.parse(observedAt);
  if (!Number.isFinite(observedMs)) throw new RangeError(`unreadable date: ${observedAt}`);
  const info = db
    .prepare(
      `INSERT OR IGNORE INTO bank_rates
         (bank_id, published_key, published_at, day, observed_ms, rate, usd_rate, benchmark_rate, document_sha, run_id, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      r.bankId, publishedKey(r.publishedAt, r.fetchedAt), r.publishedAt, istDay(observedAt), observedMs,
      r.rate, r.usdRate, r.benchmarkRate, r.documentSha, r.runId, r.fetchedAt
    );
  return info.changes === 1;
}

// Whether a reading (stored or held) has already been taken from this
// document: a kept file that was never read can then be read again.
export function documentHasReading(db: Db, documentSha: string): boolean {
  return (
    db.prepare(
      "SELECT EXISTS (SELECT 1 FROM bank_rates WHERE document_sha = ?) OR EXISTS (SELECT 1 FROM held_readings WHERE document_sha = ?)"
    ).pluck().get(documentSha, documentSha) === 1
  );
}

export function hasBankRate(db: Db, bankId: string, key: string): boolean {
  return db.prepare("SELECT 1 FROM bank_rates WHERE bank_id = ? AND published_key = ?").get(bankId, key) !== undefined;
}

export function latestBankRate(db: Db, bankId: string): BankRateRow | undefined {
  const r = db
    .prepare("SELECT * FROM bank_rates WHERE bank_id = ? ORDER BY observed_ms DESC, fetched_at DESC LIMIT 1")
    .get(bankId) as BankRateRecord | undefined;
  return r && toBankRateRow(r);
}

export function latestBankRates(db: Db): BankRateRow[] {
  const ids = db.prepare("SELECT DISTINCT bank_id FROM bank_rates ORDER BY bank_id").pluck().all() as string[];
  return ids.map((id) => latestBankRate(db, id)!);
}

export interface BenchmarkRow {
  date: string;
  rate: number;
  fetchedAt: string;
  runId: number | null;
}

interface BenchmarkRecord {
  date: string;
  rate: number;
  fetched_at: string;
  run_id: number | null;
}

const toBenchmarkRow = (r: BenchmarkRecord): BenchmarkRow => ({ date: r.date, rate: r.rate, fetchedAt: r.fetched_at, runId: r.run_id });

export function upsertBenchmark(db: Db, r: BenchmarkRow): void {
  assertRate(r.rate, "benchmark rate");
  if (!DATE_ONLY.test(r.date)) throw new RangeError(`benchmark date must be YYYY-MM-DD, got ${r.date}`);
  db.prepare(
    `INSERT INTO benchmark_rates (date, rate, fetched_at, run_id) VALUES (?, ?, ?, ?)
     ON CONFLICT(date) DO UPDATE SET rate = excluded.rate, fetched_at = excluded.fetched_at, run_id = excluded.run_id`
  ).run(r.date, r.rate, r.fetchedAt, r.runId);
}

export function latestBenchmark(db: Db): BenchmarkRow | undefined {
  const r = db.prepare("SELECT * FROM benchmark_rates ORDER BY date DESC LIMIT 1").get() as BenchmarkRecord | undefined;
  return r && toBenchmarkRow(r);
}

export function benchmarkOnOrBefore(db: Db, date: string): BenchmarkRow | undefined {
  const r = db
    .prepare("SELECT * FROM benchmark_rates WHERE date <= ? ORDER BY date DESC LIMIT 1")
    .get(date) as BenchmarkRecord | undefined;
  return r && toBenchmarkRow(r);
}

export function benchmarkCount(db: Db): number {
  return db.prepare("SELECT COUNT(*) FROM benchmark_rates").pluck().get() as number;
}

export interface DailyRate {
  date: string;
  rate: number;
}

export interface RateHistory {
  benchmark: DailyRate[];
  banks: Record<string, DailyRate[]>;
  collectingSince: string | null;
}

// One point per bank per India day: the last rate of that day.
export function getRateHistory(db: Db, opts: { sinceDate: string }): RateHistory {
  const benchmark = db
    .prepare("SELECT date, rate FROM benchmark_rates WHERE date >= ? ORDER BY date")
    .all(opts.sinceDate) as DailyRate[];
  const rows = db
    .prepare("SELECT bank_id, day, rate FROM bank_rates WHERE day >= ? ORDER BY bank_id, day, observed_ms, fetched_at")
    .all(opts.sinceDate) as { bank_id: string; day: string; rate: number }[];

  const banks: Record<string, DailyRate[]> = {};
  for (const row of rows) {
    const series = (banks[row.bank_id] ??= []);
    const last = series[series.length - 1];
    if (last && last.date === row.day) last.rate = row.rate;
    else series.push({ date: row.day, rate: row.rate });
  }
  const collectingSince = db.prepare("SELECT MIN(fetched_at) FROM bank_rates").pluck().get() as string | null;
  return { benchmark, banks, collectingSince };
}
