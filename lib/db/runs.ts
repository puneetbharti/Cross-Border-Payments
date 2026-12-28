// download_runs: one row per attempt at a scheduled slot (or a manual import).

import type { Db } from "./connection";

export type RunOutcome =
  | "ok"
  | "unchanged"
  | "http_error"
  | "timeout"
  | "blocked"
  | "blocked_robots"
  | "verify_failed"
  | "parse_failed"
  | "sanity_failed"
  | "extraction_failed"
  | "manual_import";

export interface RunRow {
  id: number;
  sourceId: string;
  slotKey: string;
  attempt: number;
  startedAt: string;
  finishedAt: string | null;
  outcome: RunOutcome | null;
  httpStatus: number | null;
  finalUrl: string | null;
  documentSha: string | null;
  error: string | null;
}

interface RunRecord {
  id: number;
  source_id: string;
  slot_key: string;
  attempt: number;
  started_at: string;
  finished_at: string | null;
  outcome: RunOutcome | null;
  http_status: number | null;
  final_url: string | null;
  document_sha: string | null;
  error: string | null;
}

function toRunRow(r: RunRecord): RunRow {
  return {
    id: r.id,
    sourceId: r.source_id,
    slotKey: r.slot_key,
    attempt: r.attempt,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    outcome: r.outcome,
    httpStatus: r.http_status,
    finalUrl: r.final_url,
    documentSha: r.document_sha,
    error: r.error,
  };
}

const SUCCESS = "('ok', 'unchanged', 'manual_import')";

export function startRun(db: Db, r: { sourceId: string; slotKey: string; attempt: number; startedAt: string }): number {
  const info = db
    .prepare("INSERT INTO download_runs (source_id, slot_key, attempt, started_at) VALUES (?, ?, ?, ?)")
    .run(r.sourceId, r.slotKey, r.attempt, r.startedAt);
  return Number(info.lastInsertRowid);
}

export function finishRun(
  db: Db,
  id: number,
  r: {
    finishedAt: string;
    outcome: RunOutcome;
    httpStatus?: number | null;
    finalUrl?: string | null;
    documentSha?: string | null;
    error?: string | null;
  }
): void {
  db.prepare(
    `UPDATE download_runs
        SET finished_at = ?, outcome = ?, http_status = ?, final_url = ?, document_sha = ?, error = ?
      WHERE id = ?`
  ).run(r.finishedAt, r.outcome, r.httpStatus ?? null, r.finalUrl ?? null, r.documentSha ?? null, r.error ?? null, id);
}

export function runsForSlot(db: Db, sourceId: string, slotKey: string): RunRow[] {
  const rows = db
    .prepare("SELECT * FROM download_runs WHERE source_id = ? AND slot_key = ? ORDER BY attempt")
    .all(sourceId, slotKey) as RunRecord[];
  return rows.map(toRunRow);
}

export function recentRuns(db: Db, sourceId: string, limit: number): RunRow[] {
  const rows = db
    .prepare("SELECT * FROM download_runs WHERE source_id = ? ORDER BY started_at DESC, id DESC LIMIT ?")
    .all(sourceId, limit) as RunRecord[];
  return rows.map(toRunRow);
}

export function latestRunPerSource(db: Db): RunRow[] {
  const rows = db
    .prepare(
      `SELECT * FROM download_runs r
        WHERE r.id = (SELECT id FROM download_runs WHERE source_id = r.source_id
                      ORDER BY started_at DESC, id DESC LIMIT 1)
        ORDER BY r.source_id`
    )
    .all() as RunRecord[];
  return rows.map(toRunRow);
}

export function lastSuccessfulRun(db: Db, sourceId: string): RunRow | undefined {
  const row = db
    .prepare(
      `SELECT * FROM download_runs WHERE source_id = ? AND outcome IN ${SUCCESS}
        ORDER BY started_at DESC, id DESC LIMIT 1`
    )
    .get(sourceId) as RunRecord | undefined;
  return row && toRunRow(row);
}

// Before the worker treated an unreadable robots.txt (timeout, dropped
// connection, 5xx, 429) as a failed request, it recorded those runs as
// "blocked_robots". Left as they are, they keep a bank marked "blocked by the
// bank's site" and on one try a day. The worker runs this once at start-up;
// it only touches rows whose error says robots.txt couldn't be read, so a real
// robots.txt refusal stays a block. Returns how many runs it changed.
export function reclassifyUnreadableRobots(db: Db): number {
  return db
    .prepare(
      `UPDATE download_runs
          SET outcome = 'http_error', http_status = NULL
        WHERE outcome = 'blocked_robots' AND error LIKE 'robots_unreachable:%'`
    )
    .run().changes;
}
