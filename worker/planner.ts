// Decides, from a source's timetable, the clock and the runs already
// recorded, whether a slot is due now. Pure: no clock, no database.

import { addDays, localParts, zonedTimeToUtcMs } from "../lib/domain/calendar";
import type { RunOutcome, RunRow } from "../lib/db/runs";
import type { ScheduleEntry } from "./schedule";

export interface Slot {
  slotKey: string;
  startMs: number;
}

export interface SourceHistory {
  runsForSlot(slotKey: string): RunRow[];
  // Newest first; at most the last 3 runs of this source.
  recentOutcomes: (RunOutcome | null)[];
}

export interface Due {
  slotKey: string;
  attempt: number;
  firstAttempt: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 4;
export const RETRY_DELAYS_MS = [15, 30, 60].map((m) => m * 60_000);
const BLOCKED: readonly (RunOutcome | null)[] = ["blocked", "blocked_robots"];

export function slotsBetween(entry: ScheduleEntry, fromMs: number, toMs: number): Slot[] {
  const slots: Slot[] = [];
  const last = localParts(toMs, entry.timeZone).date;
  for (let date = addDays(localParts(fromMs, entry.timeZone).date, -1); date <= last; date = addDays(date, 1)) {
    if (!entry.days(date)) continue;
    for (const time of entry.times) {
      const startMs = zonedTimeToUtcMs(date, time, entry.timeZone);
      if (startMs > fromMs && startMs <= toMs) slots.push({ slotKey: `${date}T${time}`, startMs });
    }
  }
  return slots.sort((a, b) => a.startMs - b.startMs);
}

// A run that never finished was cut off by a crash: treated as a failure
// worth retrying.
export function isRetryableRun(run: RunRow): boolean {
  if (run.outcome === null || run.outcome === "timeout") return true;
  if (run.outcome === "http_error") {
    return run.httpStatus === null || run.httpStatus === 429 || run.httpStatus >= 500;
  }
  return false;
}

function isBackedOff(recent: (RunOutcome | null)[]): boolean {
  return recent.length >= 3 && recent.slice(0, 3).every((o) => BLOCKED.includes(o));
}

export function planSource(entry: ScheduleEntry, nowMs: number, history: SourceHistory): Due | null {
  let slots = slotsBetween(entry, nowMs - DAY_MS, nowMs);
  if (isBackedOff(history.recentOutcomes)) {
    slots = slots.filter((s) => s.slotKey.endsWith(`T${entry.times[0]}`));
  }
  const slot = slots[slots.length - 1];
  if (!slot) return null;

  const runs = history.runsForSlot(slot.slotKey);
  if (runs.length === 0) return { slotKey: slot.slotKey, attempt: 1, firstAttempt: true };

  const last = runs[runs.length - 1];
  if (!isRetryableRun(last) || runs.length >= MAX_ATTEMPTS) return null;
  const finishedMs = Date.parse(last.finishedAt ?? last.startedAt);
  if (nowMs < finishedMs + RETRY_DELAYS_MS[runs.length - 1]) return null;
  return { slotKey: slot.slotKey, attempt: runs.length + 1, firstAttempt: false };
}
