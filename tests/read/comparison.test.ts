import { openWriter, type Db } from "../../lib/db/connection";
import { insertBankRate, upsertBenchmark } from "../../lib/db/rates";
import { finishRun, startRun } from "../../lib/db/runs";
import { BANK_SOURCES, HDFC_SOURCE, ICICI_SOURCE, buildQuote } from "../../lib/sources/indianBanks";
import { loadComparison } from "../../lib/read/comparison";

const NOW = Date.parse("2026-12-14T12:00:00Z"); // Mon 17:30 IST, 13:00 Berlin
let db: Db;
beforeEach(() => {
  db = openWriter(":memory:");
});

const ecb = (date = "2026-12-11", rate = 100.004) => upsertBenchmark(db, { date, rate, fetchedAt: "2026-12-14T00:00:00.000Z", runId: null });
const rate = (bankId: string, rate: number, publishedAt: string | null, usdRate: number | null = null, fetchedAt = "2026-12-14T04:00:00.000Z") =>
  insertBankRate(db, { bankId, publishedAt, fetchedAt, rate, usdRate, benchmarkRate: 100.004, documentSha: null, runId: null });
const runs = (sourceId: string, outcomes: ("blocked" | "blocked_robots" | "ok")[]) =>
  outcomes.forEach((outcome, i) => {
    const id = startRun(db, { sourceId, slotKey: `s${i}`, attempt: 1, startedAt: `2026-12-1${i}T04:15:00.000Z` });
    finishRun(db, id, { finishedAt: `2026-12-1${i}T04:15:05.000Z`, outcome });
  });
const ready = (c: ReturnType<typeof loadComparison>) => {
  if (c.state !== "ready") throw new Error("expected ready");
  return c;
};
const reasonFor = (c: ReturnType<typeof loadComparison>, bankId: string) => ready(c).unavailable.find((u) => u.bankId === bankId)?.reason;

describe("buildQuote", () => {
  it("is today's quote arithmetic from a stored reading", () => {
    const q = buildQuote(HDFC_SOURCE, { rate: 97.37, usdRate: null, publishedAt: "2026-12-14T09:07:34+05:30", fetchedAt: "2026-12-14T04:00:00.000Z" }, 100.004);
    expect(q).toEqual(expect.objectContaining({
      provider_id: "hdfc", quoted_rate: 97.37, flat_fee: 0, provenance: "official_document",
      published_at: "2026-12-14T09:07:34+05:30", fetched_at: "2026-12-14T04:00:00.000Z",
      fx_spread_bps: expect.closeTo(((100.004 - 97.37) / 100.004) * 10000, 6),
      amount_tier: { min: 0, max: 2_000_000 / 97.37 },
    }));
  });
  it("refuses a USD-capped source without a USD rate", () => {
    expect(() => buildQuote(ICICI_SOURCE, { rate: 97.35, usdRate: null, publishedAt: null, fetchedAt: "2026-12-14T04:00:00.000Z" }, 100)).toThrow(/USD/);
  });
});

describe("loadComparison", () => {
  it("collecting when there is no database or no ECB rate", () => {
    expect(loadComparison(null, NOW)).toEqual({ state: "collecting" });
    expect(loadComparison(db, NOW)).toEqual({ state: "collecting" });
  });

  it("shows fresh rates as quotes built from the stored reading", () => {
    ecb();
    rate("hdfc", 97.37, "2026-12-14T09:07:34+05:30");
    const c = ready(loadComparison(db, NOW));
    expect(c.benchmark).toEqual({ rate: 100.004, asOf: "2026-12-11", overdue: false });
    expect(c.quotes).toEqual([
      expect.objectContaining({ provider_id: "hdfc", quoted_rate: 97.37, published_at: "2026-12-14T09:07:34+05:30", fetched_at: "2026-12-14T04:00:00.000Z", provenance: "official_document" }),
    ]);
  });

  it("an old rate is excluded with 'no new rate since 11 Dec'", () => {
    ecb();
    rate("hdfc", 97.37, "2026-12-11T09:00:00+05:30");
    const c = loadComparison(db, Date.parse("2026-12-16T06:00:00Z"));
    expect(ready(c).quotes).toEqual([]);
    expect(reasonFor(c, "hdfc")).toBe("no new rate since 11 Dec");
  });

  it("blocked wording only when there is no fresh rate", () => {
    ecb();
    runs("sbi", ["blocked", "blocked", "blocked_robots"]);
    runs("hdfc", ["blocked", "blocked", "blocked"]);
    rate("hdfc", 97.37, "2026-12-14T09:07:34+05:30");
    const c = loadComparison(db, NOW);
    expect(reasonFor(c, "sbi")).toBe("blocked by the bank's site");
    expect(ready(c).quotes.map((q) => q.provider_id)).toEqual(["hdfc"]);
    expect(reasonFor(c, "hdfc")).toBeUndefined();
  });

  it("a bank with nothing stored is 'no rate collected yet', for every source", () => {
    ecb();
    const c = ready(loadComparison(db, NOW));
    expect(c.unavailable.map((u) => u.bankId)).toEqual(BANK_SOURCES.map((s) => s.bankId));
    expect(new Set(c.unavailable.map((u) => u.reason))).toEqual(new Set(["no rate collected yet"]));
  });

  it("USD-capped banks keep their cap; a reading without a USD rate is excluded", () => {
    ecb();
    rate("icici", 97.35, "2026-12-14T09:15:36+05:30", 85);
    rate("indusind", 97, "2026-12-14", null);
    const c = loadComparison(db, NOW);
    expect(ready(c).quotes.find((q) => q.provider_id === "icici")!.amount_tier.max).toBeCloseTo((25000 * 85) / 97.35, 6);
    expect(reasonFor(c, "indusind")).toBe("rate sheet incomplete (USD rate missing)");
  });

  it("the ECB warning follows ecbOverdue", () => {
    ecb("2026-12-11");
    expect(ready(loadComparison(db, Date.parse("2026-12-15T18:00:00Z"))).benchmark.overdue).toBe(true);
  });
});
