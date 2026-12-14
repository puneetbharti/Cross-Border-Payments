// Background collector: fetches every bank's rate on a timer so the rate
// history fills in even when nobody visits the page. Started once per server
// process from instrumentation.ts.
//
// RATE_COLLECTOR_INTERVAL_MINUTES sets the period (default 60); 0 turns it off.

import { BENCHMARK_FETCH_TIMEOUT_MS, db, loadRates } from "./rateService";
import { backfillBenchmark } from "./rateHistory";
import { fetchWithTimeout } from "./httpUtil";

const DEFAULT_INTERVAL_MINUTES = 60;
const BACKFILL_DAYS = 90;
const FIRST_RUN_DELAY_MS = 5000; // let the server finish starting first

const globalState = globalThis as typeof globalThis & { __rateCollectorStarted?: boolean };

export function collectorIntervalMs(env: string | undefined): number {
  if (env === undefined || env.trim() === "") return DEFAULT_INTERVAL_MINUTES * 60_000;
  const minutes = Number(env);
  if (!Number.isFinite(minutes) || minutes < 0) return DEFAULT_INTERVAL_MINUTES * 60_000;
  // Below 10 minutes the quote cache would answer anyway; don't spin faster.
  return minutes === 0 ? 0 : Math.max(minutes, 10) * 60_000;
}

const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function startRateCollector(): void {
  // Dev-mode reloads can re-run instrumentation; one collector per process.
  if (globalState.__rateCollectorStarted) return;
  const intervalMs = collectorIntervalMs(process.env.RATE_COLLECTOR_INTERVAL_MINUTES);
  if (intervalMs === 0) {
    console.log("[rate-collector] off (RATE_COLLECTOR_INTERVAL_MINUTES=0)");
    return;
  }
  globalState.__rateCollectorStarted = true;

  let running = false;
  const collect = async () => {
    if (running) return;
    running = true;
    try {
      const { quotes, failures } = await loadRates();
      const fresh = quotes.filter((q) => !q.stale).length;
      console.log(`[rate-collector] ${fresh} fresh bank rates recorded, ${failures.length} unavailable`);
    } catch (err) {
      console.error("[rate-collector] collection failed", err);
    } finally {
      running = false;
    }
  };

  const first = setTimeout(async () => {
    const now = Date.now();
    try {
      const n = await backfillBenchmark(db, {
        fromDate: isoDate(now - BACKFILL_DAYS * 86_400_000),
        toDate: isoDate(now),
        fetchFn: (url) => fetchWithTimeout(url, BENCHMARK_FETCH_TIMEOUT_MS),
      });
      console.log(`[rate-collector] benchmark history backfilled: ${n} days`);
    } catch (err) {
      console.error("[rate-collector] benchmark backfill failed", err);
    }
    await collect();
    setInterval(collect, intervalMs).unref();
  }, FIRST_RUN_DELAY_MS);
  first.unref();
  console.log(`[rate-collector] collecting every ${intervalMs / 60_000} min`);
}
