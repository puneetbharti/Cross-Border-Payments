// Per-source health for /api/status (spec §10): public, so only outcomes,
// times and counts — never paths or document contents.

import type { Db } from "../db/connection";
import { unresolvedHeld } from "../db/heldReadings";
import { readHeartbeat } from "../db/heartbeat";
import { latestBankRate, latestBenchmark } from "../db/rates";
import { lastSuccessfulRun, recentRuns, type RunOutcome } from "../db/runs";

export interface SourceStatus {
  sourceId: string;
  lastSuccessAt: string | null;
  lastRunAt: string | null;
  lastOutcome: string | null;
  lastError: string | null;
  consecutiveFailures: number;
  blocked: boolean;
  latestRateDate: string | null;
  heldReadings: number;
}

export interface Status {
  heartbeat: { at: string; ageSeconds: number; version: string } | null;
  sources: SourceStatus[];
}

const SUCCESS = new Set<RunOutcome | null>(["ok", "unchanged", "manual_import"]);
const BLOCKED = new Set<RunOutcome | null>(["blocked", "blocked_robots"]);
const LOOK_BACK = 20;

// A stored error can quote a local file path (an fs error from the worker).
// Paths are replaced; URLs (preceded by "//" or a host name) are kept.
const LOCAL_PATH = /(?<![\w:/.~-])(?:\/[^\s/'",:)]+){2,}/g;
export function publicError(message: string | null): string | null {
  return message === null ? null : message.replace(LOCAL_PATH, "<path>");
}

function sourceStatus(db: Db, sourceId: string): SourceStatus {
  const runs = recentRuns(db, sourceId, LOOK_BACK);
  const finished = runs.filter((r) => r.outcome !== null);
  const firstSuccess = finished.findIndex((r) => SUCCESS.has(r.outcome));
  const success = lastSuccessfulRun(db, sourceId);
  const last = runs[0];
  const latestRateDate = sourceId === "ecb" ? (latestBenchmark(db)?.date ?? null) : (latestBankRate(db, sourceId)?.day ?? null);
  return {
    sourceId,
    lastSuccessAt: success ? (success.finishedAt ?? success.startedAt) : null,
    lastRunAt: last?.startedAt ?? null,
    lastOutcome: last?.outcome ?? null,
    lastError: publicError(last?.error ?? null),
    consecutiveFailures: firstSuccess === -1 ? finished.length : firstSuccess,
    blocked: finished.length >= 3 && finished.slice(0, 3).every((r) => BLOCKED.has(r.outcome)),
    latestRateDate,
    heldReadings: sourceId === "ecb" ? 0 : unresolvedHeld(db, sourceId).length,
  };
}

export function loadStatus(db: Db | null, nowMs: number, sourceIds: readonly string[]): Status {
  if (!db) return { heartbeat: null, sources: [] };
  const hb = readHeartbeat(db);
  return {
    heartbeat: hb ? { at: hb.at, ageSeconds: Math.round((nowMs - Date.parse(hb.at)) / 1000), version: hb.version } : null,
    sources: sourceIds.map((id) => sourceStatus(db, id)),
  };
}
