// A known rates.sqlite for the end-to-end tests, written the way the worker
// writes it. Dates are relative to "now", so the freshness rules always see
// the same picture:
//
// - HDFC, ICICI, IOB, PNB, Canara: a rate dated today (IST) → shown
// - SBI: a rate 10 days old → "no new rate since …"
// - Bank of Baroda: 3 blocked runs, no rate → "blocked by the bank's site"
// - IndusInd: one failed run whose error quotes a file path → "no rate
//   collected yet", and /api/status must not show the path
// - ECB: the latest expected working day, plus 4 days of history

import fs from "fs";
import path from "path";
import { openWriter, ratesDbPath } from "../../lib/db/connection";
import { writeHeartbeat } from "../../lib/db/heartbeat";
import { insertBankRate, upsertBenchmark } from "../../lib/db/rates";
import { finishRun, startRun, type RunOutcome } from "../../lib/db/runs";
import { addDays, isEcbWorkingDay } from "../../lib/domain/calendar";
import { indiaToday, latestExpectedEcbDate, shortDate } from "../../lib/read/freshness";

export const ECB_RATE = 100.004;

// EUR TT buying rates; ICICI's USD rate drives its USD 25,000 limit.
export const BANK_RATES = {
  iob: 99.19,
  canara: 98.8125,
  pnb: 98.75,
  hdfc: 97.37,
  icici: 97.35,
} as const;
export const ICICI_USD_RATE = 90.73;
export const SBI_STALE_RATE = 96.5;

export interface Seeded {
  today: string;
  ecbDate: string;
  sbiDay: string;
  unavailable: Record<"sbi" | "bob" | "indusind", string>;
}

export function seedRates(dir: string, nowMs: number = Date.now()): Seeded {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const db = openWriter(ratesDbPath(dir));
  const nowIso = new Date(nowMs).toISOString();
  const today = indiaToday(nowMs);
  const ecbDate = latestExpectedEcbDate(nowMs);
  const sbiDay = addDays(today, -10);

  let slot = 0;
  const run = (sourceId: string, outcome: RunOutcome, error: string | null = null) => {
    const at = new Date(nowMs - (100 - slot) * 60_000).toISOString();
    const id = startRun(db, { sourceId, slotKey: `e2e-${slot++}`, attempt: 1, startedAt: at });
    finishRun(db, id, { finishedAt: at, outcome, error });
    return id;
  };

  let day = ecbDate;
  for (let i = 0; i < 5; ) {
    if (isEcbWorkingDay(day)) {
      upsertBenchmark(db, { date: day, rate: i === 0 ? ECB_RATE : ECB_RATE + 0.1 * i, fetchedAt: nowIso, runId: run("ecb", "ok") });
      i++;
    }
    day = addDays(day, -1);
  }

  for (const [bankId, rate] of Object.entries(BANK_RATES)) {
    const runId = run(bankId, "ok");
    insertBankRate(db, {
      bankId,
      publishedAt: `${today}T09:30:00+05:30`,
      fetchedAt: nowIso,
      rate,
      usdRate: bankId === "icici" ? ICICI_USD_RATE : null,
      benchmarkRate: ECB_RATE,
      documentSha: null,
      runId,
    });
  }

  insertBankRate(db, {
    bankId: "sbi",
    publishedAt: sbiDay,
    fetchedAt: `${sbiDay}T05:00:00.000Z`,
    rate: SBI_STALE_RATE,
    usdRate: null,
    benchmarkRate: ECB_RATE,
    documentSha: null,
    runId: run("sbi", "ok"),
  });
  run("sbi", "verify_failed", "wrong_file_type: expected a PDF, got something else");

  for (let i = 0; i < 3; i++) run("bob", "blocked_robots", "robots_disallowed: robots.txt on bankofbaroda.bank.in disallows this path");
  run("indusind", "parse_failed", "EACCES: permission denied, open '/app/data/documents/abc123.pdf.gz.tmp'");

  writeHeartbeat(db, nowIso, "e2e");
  db.close();

  return {
    today,
    ecbDate,
    sbiDay,
    unavailable: {
      sbi: `no new rate since ${shortDate(sbiDay)}`,
      bob: "blocked by the bank's site",
      indusind: "no rate collected yet",
    },
  };
}

export const E2E_DATA = path.join(__dirname, "..", ".data");
export const SEEDED_DIR = path.join(E2E_DATA, "seeded");
export const EMPTY_DIR = path.join(E2E_DATA, "empty");
