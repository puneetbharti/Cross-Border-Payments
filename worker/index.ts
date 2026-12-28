// The worker: the only part of the system that downloads from banks or
// writes rates. Usage:
//   node dist/worker.mjs                 run the schedule until stopped
//   node dist/worker.mjs --once <id>     run one source now and exit
// Settings: DATA_DIR (default ./data), WORKER_CONTACT_URL (optional).

import path from "path";
import { dataDir, openWriter, ratesDbPath } from "../lib/db/connection";
import { pruneHtmlDocuments } from "../lib/db/documents";
import { writeHeartbeat } from "../lib/db/heartbeat";
import { importLegacyHistory } from "../lib/db/legacyImport";
import { benchmarkCount } from "../lib/db/rates";
import { reclassifyUnreadableRobots } from "../lib/db/runs";
import { extractPdfText } from "../lib/fetch/extractText";
import { createRobotsCache } from "../lib/fetch/robots";
import { buildUserAgent } from "../lib/fetch/secureFetch";
import { BANK_SOURCES } from "../lib/sources/indianBanks";
import { ECB_DAILY, ECB_HIST_90D } from "../lib/sources/benchmark";
import type { Job, JobContext } from "./jobContext";
import { ecbJob } from "./jobs/ecbBenchmark";
import { indianBankJob } from "./jobs/indianBankRates";
import { createRunner } from "./runner";
import { buildSchedule } from "./schedule";
import { WORKER_VERSION } from "./version";

const TICK_MS = 60_000;
const HTML_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;
// Under Docker's default 10 s stop grace period.
const SHUTDOWN_WAIT_MS = 8_000;
const MIN_BENCHMARK_ROWS = 20;

const log = (event: Record<string, unknown>) => console.log(JSON.stringify({ at: new Date().toISOString(), ...event }));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function main(argv: string[]): Promise<number> {
  const dir = dataDir();
  const db = openWriter(ratesDbPath(dir));
  const ctx: JobContext = {
    db,
    dataDir: dir,
    userAgent: buildUserAgent(process.env.WORKER_CONTACT_URL),
    robots: createRobotsCache(),
    nowMs: Date.now,
    extractText: extractPdfText,
    log,
  };
  const hostOf = (url: string) => new URL(url).hostname;
  const jobs = new Map<string, { job: Job; host: string }>([
    ...BANK_SOURCES.map((s) => [s.bankId, { job: indianBankJob(s), host: hostOf(s.url) }] as const),
    ["ecb", { job: ecbJob(ECB_DAILY), host: hostOf(ECB_DAILY.url) }],
    ["ecb-backfill", { job: ecbJob(ECB_HIST_90D), host: hostOf(ECB_HIST_90D.url) }],
  ]);
  const runner = createRunner({
    db,
    jobs,
    schedule: buildSchedule(BANK_SOURCES.map((s) => s.bankId)),
    ctx,
    random: Math.random,
    sleep,
  });
  log({ event: "worker_start", version: WORKER_VERSION, dataDir: dir });
  const reclassified = reclassifyUnreadableRobots(db);
  if (reclassified > 0) log({ event: "runs_reclassified", rows: reclassified, from: "blocked_robots", to: "http_error" });

  // History first: the ECB backfill, then the old rate history, which
  // needs ECB rates to record each copied reading's markup baseline.
  if (benchmarkCount(db) < MIN_BENCHMARK_ROWS) await runner.runNow("ecb-backfill");
  const copied = importLegacyHistory(db, path.join(dir, "cache.sqlite"));
  if (copied > 0) log({ event: "legacy_history_copied", rows: copied });

  const onceIndex = argv.indexOf("--once");
  if (onceIndex >= 0) {
    const sourceId = argv[onceIndex + 1];
    if (!sourceId || !jobs.has(sourceId)) {
      log({ event: "usage", error: `--once needs one of: ${[...jobs.keys()].join(", ")}` });
      db.close();
      return 2;
    }
    const result = await runner.runNow(sourceId);
    db.close();
    return result.outcome === "ok" || result.outcome === "unchanged" ? 0 : 1;
  }

  let lastPruneDay = "";
  const tick = async () => {
    const now = Date.now();
    writeHeartbeat(db, new Date(now).toISOString(), WORKER_VERSION);
    await runner.tick();
    const day = new Date(now).toISOString().slice(0, 10);
    if (day !== lastPruneDay) {
      lastPruneDay = day;
      const pruned = pruneHtmlDocuments(db, dir, new Date(now - HTML_RETENTION_MS).toISOString());
      if (pruned > 0) log({ event: "html_pruned", files: pruned });
    }
  };
  const safeTick = () => tick().catch((err) => log({ event: "tick_error", error: String(err) }));
  await safeTick();
  const timer = setInterval(safeTick, TICK_MS);

  return new Promise<number>((resolve) => {
    const stop = async (signal: string) => {
      clearInterval(timer);
      runner.stop();
      log({ event: "worker_stopping", signal });
      await Promise.race([runner.idle(), sleep(SHUTDOWN_WAIT_MS)]);
      db.close();
      resolve(0);
    };
    process.once("SIGTERM", () => void stop("SIGTERM"));
    process.once("SIGINT", () => void stop("SIGINT"));
  });
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    log({ event: "worker_failed", error: err instanceof Error ? err.stack ?? err.message : String(err) });
    process.exit(1);
  }
);
