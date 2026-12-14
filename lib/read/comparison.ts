// What the comparison shows (spec §10): each bank's latest accepted rate if
// it is fresh enough, otherwise the reason it isn't shown. Reads only.

import type { Db } from "../db/connection";
import { latestBankRates, latestBenchmark } from "../db/rates";
import { recentRuns } from "../db/runs";
import { BANK_SOURCES, buildQuote, type RateSource } from "../sources/indianBanks";
import type { Quote } from "../domain/types";
import { ecbOverdue, isRateFresh, shortDate } from "./freshness";

export type Comparison =
  | { state: "collecting" }
  | {
      state: "ready";
      benchmark: { rate: number; asOf: string; overdue: boolean };
      quotes: Quote[];
      unavailable: { bankId: string; reason: string }[];
    };

const BLOCKED = new Set(["blocked", "blocked_robots"]);

function isBackedOff(db: Db, bankId: string): boolean {
  const last = recentRuns(db, bankId, 3);
  return last.length === 3 && last.every((r) => r.outcome !== null && BLOCKED.has(r.outcome));
}

export function loadComparison(db: Db | null, nowMs: number, sources: RateSource[] = BANK_SOURCES): Comparison {
  if (!db) return { state: "collecting" };
  const ecb = latestBenchmark(db);
  if (!ecb) return { state: "collecting" };

  const latest = new Map(latestBankRates(db).map((r) => [r.bankId, r]));
  const quotes: Quote[] = [];
  const unavailable: { bankId: string; reason: string }[] = [];

  for (const source of sources) {
    const row = latest.get(source.bankId);
    if (row && isRateFresh(row.day, nowMs)) {
      try {
        quotes.push(buildQuote(source, row, ecb.rate));
      } catch {
        unavailable.push({ bankId: source.bankId, reason: "rate sheet incomplete (USD rate missing)" });
      }
      continue;
    }
    const reason = isBackedOff(db, source.bankId)
      ? "blocked by the bank's site"
      : row
        ? `no new rate since ${shortDate(row.day)}`
        : "no rate collected yet";
    unavailable.push({ bankId: source.bankId, reason });
  }

  return {
    state: "ready",
    benchmark: { rate: ecb.rate, asOf: ecb.date, overdue: ecbOverdue(ecb.date, nowMs) },
    quotes,
    unavailable,
  };
}
