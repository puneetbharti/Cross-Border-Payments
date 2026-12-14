// Readings that failed a sanity check: kept, never shown, until two rate
// sheets agree or the operator accepts them (the rules live in the worker).

import type { Db } from "./connection";
import { assertRate, insertBankRate, publishedKey } from "./rates";

export type HeldResolution = "accepted_auto" | "accepted_operator" | "superseded";

export interface HoldInput {
  bankId: string;
  publishedAt: string | null;
  rate: number;
  usdRate: number | null;
  benchmarkRate: number;
  markup: number;
  reason: string;
  documentSha: string | null;
  runId: number | null;
  heldAt: string;
}

export interface HeldReading extends HoldInput {
  id: number;
  publishedKey: string;
  resolved: HeldResolution | null;
}

interface HeldRecord {
  id: number;
  bank_id: string;
  published_key: string;
  published_at: string | null;
  rate: number;
  usd_rate: number | null;
  benchmark_rate: number;
  markup: number;
  reason: string;
  document_sha: string | null;
  run_id: number | null;
  held_at: string;
  resolved: HeldResolution | null;
}

function toHeld(r: HeldRecord): HeldReading {
  return {
    id: r.id,
    bankId: r.bank_id,
    publishedKey: r.published_key,
    publishedAt: r.published_at,
    rate: r.rate,
    usdRate: r.usd_rate,
    benchmarkRate: r.benchmark_rate,
    markup: r.markup,
    reason: r.reason,
    documentSha: r.document_sha,
    runId: r.run_id,
    heldAt: r.held_at,
    resolved: r.resolved,
  };
}

export function holdReading(db: Db, r: HoldInput): number {
  assertRate(r.rate);
  assertRate(r.benchmarkRate, "benchmark rate");
  const info = db
    .prepare(
      `INSERT INTO held_readings (bank_id, published_key, published_at, rate, usd_rate, benchmark_rate, markup,
                                  reason, document_sha, run_id, held_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      r.bankId, publishedKey(r.publishedAt, r.heldAt), r.publishedAt, r.rate, r.usdRate, r.benchmarkRate,
      r.markup, r.reason, r.documentSha, r.runId, r.heldAt
    );
  return Number(info.lastInsertRowid);
}

export function unresolvedHeld(db: Db, bankId: string): HeldReading[] {
  const rows = db
    .prepare("SELECT * FROM held_readings WHERE bank_id = ? AND resolved IS NULL ORDER BY held_at, id")
    .all(bankId) as HeldRecord[];
  return rows.map(toHeld);
}

// All or nothing: an unknown or already-resolved id rolls everything back.
export function acceptHeld(db: Db, ids: number[], resolution: "accepted_auto" | "accepted_operator"): number {
  const get = db.prepare("SELECT * FROM held_readings WHERE id = ?");
  const mark = db.prepare("UPDATE held_readings SET resolved = ? WHERE id = ?");
  return db.transaction(() => {
    let added = 0;
    for (const id of ids) {
      const row = get.get(id) as HeldRecord | undefined;
      if (!row) throw new Error(`held reading ${id} does not exist`);
      if (row.resolved) throw new Error(`held reading ${id} is already ${row.resolved}`);
      const h = toHeld(row);
      const isNew = insertBankRate(db, {
        bankId: h.bankId,
        publishedAt: h.publishedAt,
        fetchedAt: h.heldAt,
        rate: h.rate,
        usdRate: h.usdRate,
        benchmarkRate: h.benchmarkRate,
        documentSha: h.documentSha,
        runId: h.runId,
      });
      if (isNew) added++;
      mark.run(resolution, id);
    }
    return added;
  })();
}

export function supersedeHeld(db: Db, ids: number[]): void {
  const mark = db.prepare("UPDATE held_readings SET resolved = 'superseded' WHERE id = ? AND resolved IS NULL");
  db.transaction(() => ids.forEach((id) => mark.run(id)))();
}
