import { openWriter, type Db } from "../../lib/db/connection";
import { holdReading } from "../../lib/db/heldReadings";
import { writeHeartbeat } from "../../lib/db/heartbeat";
import { insertBankRate, upsertBenchmark } from "../../lib/db/rates";
import { finishRun, startRun, type RunOutcome } from "../../lib/db/runs";
import { loadStatus } from "../../lib/read/status";

const NOW = Date.parse("2026-12-14T10:01:30.000Z");
const IDS = ["hdfc", "sbi", "pnb", "canara", "ecb"];
let db: Db;
let n = 0;
beforeEach(() => {
  db = openWriter(":memory:");
});
const run = (sourceId: string, outcome: RunOutcome, error: string | null = null) => {
  const t = new Date(Date.parse("2026-12-14T04:00:00.000Z") + n++ * 60_000).toISOString();
  const id = startRun(db, { sourceId, slotKey: `s${n}`, attempt: 1, startedAt: t });
  finishRun(db, id, { finishedAt: t, outcome, error });
  return t;
};

describe("loadStatus", () => {
  it("is empty without a database", () => {
    expect(loadStatus(null, NOW, IDS)).toEqual({ heartbeat: null, sources: [] });
  });

  it("reports each source's runs, failures, back-off, rate date and held readings", () => {
    const okAt = run("hdfc", "ok");
    const lastAt = run("hdfc", "timeout", "timeout: took too long");
    insertBankRate(db, { bankId: "hdfc", publishedAt: "2026-12-14T09:07:34+05:30", fetchedAt: okAt, rate: 97.37, usdRate: null, benchmarkRate: 100, documentSha: null, runId: null });
    ["blocked", "blocked", "blocked"].forEach((o) => run("sbi", o as RunOutcome));
    holdReading(db, { bankId: "pnb", publishedAt: "2026-12-14", rate: 90, usdRate: null, benchmarkRate: 100, markup: 0.1, reason: "range: …", documentSha: null, runId: null, heldAt: okAt });
    upsertBenchmark(db, { date: "2026-12-11", rate: 100.004, fetchedAt: okAt, runId: null });

    const s = Object.fromEntries(loadStatus(db, NOW, IDS).sources.map((x) => [x.sourceId, x]));
    expect(s.hdfc).toEqual({
      sourceId: "hdfc", lastSuccessAt: okAt, lastRunAt: lastAt, lastOutcome: "timeout", lastError: "timeout: took too long",
      consecutiveFailures: 1, blocked: false, latestRateDate: "2026-12-14", heldReadings: 0,
    });
    expect(s.sbi).toEqual(expect.objectContaining({ blocked: true, consecutiveFailures: 3, lastSuccessAt: null }));
    expect(s.pnb.heldReadings).toBe(1);
    expect(s.ecb.latestRateDate).toBe("2026-12-11");
    expect(s.canara).toEqual({
      sourceId: "canara", lastSuccessAt: null, lastRunAt: null, lastOutcome: null, lastError: null,
      consecutiveFailures: 0, blocked: false, latestRateDate: null, heldReadings: 0,
    });
  });

  it("never publishes a file path from a stored error, but keeps URLs", () => {
    run("hdfc", "parse_failed", "EACCES: permission denied, open '/app/data/documents/abc123.pdf.gz.tmp'");
    run("pnb", "http_error", "HTTP 503 from https://www.pnb.bank.in/rates/card-rates.pdf");
    const s = Object.fromEntries(loadStatus(db, NOW, IDS).sources.map((x) => [x.sourceId, x]));
    expect(s.hdfc.lastError).toBe("EACCES: permission denied, open '<path>'");
    expect(s.pnb.lastError).toBe("HTTP 503 from https://www.pnb.bank.in/rates/card-rates.pdf");
  });

  it("reports the heartbeat age in seconds", () => {
    writeHeartbeat(db, "2026-12-14T10:00:00.000Z", "0.1.0");
    expect(loadStatus(db, NOW, IDS).heartbeat).toEqual({ at: "2026-12-14T10:00:00.000Z", ageSeconds: 90, version: "0.1.0" });
  });

  it("never exposes paths or document contents", () => {
    run("hdfc", "verify_failed", "identity_missing: expected text matching /HDFC Bank/i was not found");
    const json = JSON.stringify(loadStatus(db, NOW, IDS));
    expect(json).not.toMatch(/documents\//);
    expect(json).not.toMatch(/<html/i);
  });
});
