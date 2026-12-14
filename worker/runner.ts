// Runs due jobs: at most a few at once overall and one at a time per host,
// each slot's first attempt after a short random delay so runs don't all
// hit the banks at the same second. Every attempt is recorded in
// download_runs before it starts, so a crash leaves a trace and a restart
// never repeats a finished slot.

import type { Db } from "../lib/db/connection";
import { finishRun, recentRuns, runsForSlot, startRun } from "../lib/db/runs";
import { jobResultForError, type Job, type JobContext, type JobResult } from "./jobContext";
import { planSource } from "./planner";
import type { ScheduleEntry } from "./schedule";

export interface RunnerDeps {
  db: Db;
  jobs: Map<string, { job: Job; host: string }>;
  schedule: ScheduleEntry[];
  ctx: JobContext;
  random: () => number;
  sleep: (ms: number) => Promise<void>;
  maxConcurrent?: number;
}

export function createRunner(deps: RunnerDeps) {
  const max = deps.maxConcurrent ?? 4;
  const activeSources = new Set<string>();
  const busyHosts = new Set<string>();
  const inFlight = new Set<Promise<void>>();
  let stopping = false;
  const iso = () => new Date(deps.ctx.nowMs()).toISOString();

  async function execute(sourceId: string, job: Job, runId: number): Promise<JobResult> {
    let result: JobResult;
    try {
      result = await job(deps.ctx, runId);
    } catch (err) {
      result = jobResultForError(err);
    }
    finishRun(deps.db, runId, { finishedAt: iso(), ...result });
    deps.ctx.log({ event: "run_finished", sourceId, runId, ...result });
    return result;
  }

  function launch(sourceId: string, entry: { job: Job; host: string }, runId: number, delay: boolean): void {
    activeSources.add(sourceId);
    busyHosts.add(entry.host);
    const run = async () => {
      if (delay) await deps.sleep(1000 + Math.floor(deps.random() * 29000));
      // Stopping during the delay: the bank was never contacted. The run
      // stays unfinished, which counts as a crash and is retried later.
      if (stopping) return;
      await execute(sourceId, entry.job, runId);
    };
    const p: Promise<void> = run()
      .catch((err) => deps.ctx.log({ event: "runner_error", sourceId, error: String(err) }))
      .finally(() => {
      activeSources.delete(sourceId);
      busyHosts.delete(entry.host);
      inFlight.delete(p);
    });
    inFlight.add(p);
  }

  async function tick(): Promise<void> {
    if (stopping) return;
    const nowMs = deps.ctx.nowMs();
    for (const entry of deps.schedule) {
      if (activeSources.size >= max) break;
      const job = deps.jobs.get(entry.sourceId);
      if (!job || activeSources.has(entry.sourceId) || busyHosts.has(job.host)) continue;
      const due = planSource(entry, nowMs, {
        runsForSlot: (k) => runsForSlot(deps.db, entry.sourceId, k),
        recentOutcomes: recentRuns(deps.db, entry.sourceId, 3).map((r) => r.outcome),
      });
      if (!due) continue;
      const runId = startRun(deps.db, { sourceId: entry.sourceId, slotKey: due.slotKey, attempt: due.attempt, startedAt: iso() });
      deps.ctx.log({ event: "run_started", sourceId: entry.sourceId, slotKey: due.slotKey, attempt: due.attempt });
      launch(entry.sourceId, job, runId, due.firstAttempt);
    }
  }

  async function runNow(sourceId: string): Promise<JobResult> {
    const entry = deps.jobs.get(sourceId);
    if (!entry) throw new Error(`unknown source: ${sourceId}`);
    const runId = startRun(deps.db, { sourceId, slotKey: `manual:${iso()}`, attempt: 1, startedAt: iso() });
    return execute(sourceId, entry.job, runId);
  }

  async function idle(): Promise<void> {
    while (inFlight.size > 0) await Promise.all([...inFlight]);
  }

  function stop(): void {
    stopping = true;
  }

  return { tick, runNow, idle, stop };
}
