// One-time copy of the old rate history (data/cache.sqlite,
// bank_rate_history) into rates.sqlite. Safe to run on every start: rows
// already copied are skipped. The old file is opened read-only and left in
// place for the operator to delete.

import Database from "better-sqlite3";
import fs from "fs";
import type { Db } from "./connection";
import { benchmarkOnOrBefore } from "./rates";

interface LegacyRow {
  bank_id: string;
  observed_key: string;
  day: string;
  observed_ms: number;
  rate: number;
  published_at: string | null;
  fetched_at: string;
}

export function importLegacyHistory(db: Db, legacyPath: string): number {
  if (!fs.existsSync(legacyPath)) return 0;
  const old = new Database(legacyPath, { readonly: true, fileMustExist: true });
  try {
    const hasTable = old
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bank_rate_history'")
      .get();
    if (!hasTable) return 0;
    const rows = old
      .prepare("SELECT bank_id, observed_key, day, observed_ms, rate, published_at, fetched_at FROM bank_rate_history")
      .all() as LegacyRow[];

    const insert = db.prepare(
      `INSERT OR IGNORE INTO bank_rates
         (bank_id, published_key, published_at, day, observed_ms, rate, usd_rate, benchmark_rate, document_sha, run_id, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, NULL, NULL, ?)`
    );
    // Copied rows that got no ECB rate (the copy ran before any ECB rate was
    // stored) are filled in on later runs. Copied rows are the ones with no
    // document; the worker always records one.
    const missing = db.prepare(
      "SELECT bank_id, published_key, day FROM bank_rates WHERE benchmark_rate IS NULL AND document_sha IS NULL"
    );
    const fill = db.prepare("UPDATE bank_rates SET benchmark_rate = ? WHERE bank_id = ? AND published_key = ?");
    return db.transaction(() => {
      for (const r of missing.all() as { bank_id: string; published_key: string; day: string }[]) {
        const ecb = benchmarkOnOrBefore(db, r.day)?.rate;
        if (ecb !== undefined) fill.run(ecb, r.bank_id, r.published_key);
      }
      let added = 0;
      for (const r of rows) {
        if (!Number.isFinite(r.rate) || r.rate <= 0) continue;
        const ecb = benchmarkOnOrBefore(db, r.day)?.rate ?? null;
        added += insert.run(r.bank_id, r.observed_key, r.published_at, r.day, r.observed_ms, r.rate, ecb, r.fetched_at).changes;
      }
      return added;
    })();
  } finally {
    old.close();
  }
}
