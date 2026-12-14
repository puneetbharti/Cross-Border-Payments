// Shared by the /api/compare route and the background collector
// (lib/rateCollector.ts): one place that fetches the benchmark and every
// bank's rate, through the SQLite-backed caches, and records what it got
// in the rate history.

import path from "path";
import { getBenchmarkRate } from "./benchmarkRate";
import { getAllProviderQuotes } from "./providerQuotes";
import type { ProviderQuotesResult, QuoteCacheEntry } from "./providerQuotes";
import { extractPdfText } from "./pdfRateWorker";
import { secureSourceFetch } from "./fetch/sourceFetcher";
import type { BenchmarkCacheEntry, BenchmarkRateResult } from "./types";
import { openKvDb } from "./sqliteKv";
import { createSqliteCacheStore } from "./cacheStore";
import { fetchWithTimeout } from "./httpUtil";
import { recordSnapshot } from "./rateHistory";

const BENCHMARK_CACHE_TTL_MS = 5 * 60 * 1000;
const QUOTE_CACHE_TTL_MS = 10 * 60 * 1000; // rate sheets change at most a few times a day; this avoids hammering banks
export const BENCHMARK_FETCH_TIMEOUT_MS = 8000; // a hung upstream shouldn't hold a request open for minutes

// Module-level singletons, persisted across restarts in data/cache.sqlite.
export const db = openKvDb(path.join(process.cwd(), "data", "cache.sqlite"));
// The route and the collector can load this module separately (different
// bundles), each with its own connection: wait out the other's write lock
// rather than fail.
db.pragma("busy_timeout = 5000");

const benchmarkCache = createSqliteCacheStore<BenchmarkCacheEntry>(db, "benchmark");
const quoteCache = createSqliteCacheStore<QuoteCacheEntry>(db, "quote");

export interface LoadedRates extends ProviderQuotesResult {
  benchmark: BenchmarkRateResult;
}

// Throws only when the benchmark is unavailable and there's no cached copy.
export async function loadRates(): Promise<LoadedRates> {
  const benchmark = await getBenchmarkRate("EUR", "INR", benchmarkCache, {
    fetchFn: (fetchUrl) => fetchWithTimeout(fetchUrl, BENCHMARK_FETCH_TIMEOUT_MS),
    nowMs: () => Date.now(),
    cacheTtlMs: BENCHMARK_CACHE_TTL_MS,
  });

  const { quotes, failures } = await getAllProviderQuotes(benchmark.rate, quoteCache, {
    fetchPdf: secureSourceFetch,
    extractText: extractPdfText,
    nowIso: () => new Date().toISOString(),
    nowMs: () => Date.now(),
    cacheTtlMs: QUOTE_CACHE_TTL_MS,
  });

  recordSnapshot(db, { benchmark, quotes });
  return { benchmark, quotes, failures };
}
