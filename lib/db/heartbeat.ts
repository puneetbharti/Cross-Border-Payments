// The worker's "I'm alive" row: one row, rewritten every tick. Docker's
// health check and /api/status read its age.

import type { Db } from "./connection";

export function writeHeartbeat(db: Db, at: string, version: string): void {
  db.prepare(
    "INSERT INTO worker_heartbeat (id, at, version) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET at = excluded.at, version = excluded.version"
  ).run(at, version);
}

export function readHeartbeat(db: Db): { at: string; version: string } | undefined {
  return db.prepare("SELECT at, version FROM worker_heartbeat WHERE id = 1").get() as
    | { at: string; version: string }
    | undefined;
}

export function heartbeatAgeMs(db: Db, nowMs: number): number | null {
  const hb = readHeartbeat(db);
  return hb ? nowMs - Date.parse(hb.at) : null;
}
