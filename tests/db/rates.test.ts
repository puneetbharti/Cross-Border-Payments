import { openWriter, type Db } from "../../lib/db/connection";
import {
  benchmarkCount,
  benchmarkOnOrBefore,
  getRateHistory,
  hasBankRate,
  insertBankRate,
  istDay,
  latestBankRate,
  latestBankRates,
  latestBenchmark,
  publishedKey,
  upsertBenchmark,
} from "../../lib/db/rates";

const base = { bankId: "hdfc", usdRate: null, benchmarkRate: 100.004, documentSha: null, runId: null };
const T = "2026-12-14T04:00:00.000Z";
let db: Db;
beforeEach(() => {
  db = openWriter(":memory:");
});

describe("keys and days", () => {
  it("publishedKey uses the printed date, else the UTC fetch hour", () => {
    expect(publishedKey("2026-12-14", T)).toBe("2026-12-14");
    expect(publishedKey(null, T)).toBe("fetched:2026-12-14T04");
  });
  it("istDay keeps plain dates and converts times to the India day", () => {
    expect(istDay("2026-12-14")).toBe("2026-12-14");
    expect(istDay("2026-12-14T18:29:00.000Z")).toBe("2026-12-14");
    expect(istDay("2026-12-14T18:30:00.000Z")).toBe("2026-12-15");
  });
});

describe("bank rates", () => {
  it("stores a dated reading keyed by its rate date", () => {
    expect(insertBankRate(db, { ...base, publishedAt: "2026-12-14T09:07:34+05:30", fetchedAt: T, rate: 98.1 })).toBe(true);
    expect(latestBankRate(db, "hdfc")).toEqual(
      expect.objectContaining({ publishedKey: "2026-12-14T09:07:34+05:30", day: "2026-12-14", rate: 98.1, benchmarkRate: 100.004, fetchedAt: T })
    );
    expect(hasBankRate(db, "hdfc", "2026-12-14T09:07:34+05:30")).toBe(true);
  });

  it("the same rate sheet twice keeps the first row", () => {
    const sheet = { ...base, publishedAt: "2026-12-14T09:07:34+05:30", fetchedAt: T };
    insertBankRate(db, { ...sheet, rate: 98.1 });
    expect(insertBankRate(db, { ...sheet, fetchedAt: "2026-12-14T06:00:00.000Z", rate: 97 })).toBe(false);
    expect(latestBankRate(db, "hdfc")!.rate).toBe(98.1);
    expect(db.prepare("SELECT COUNT(*) FROM bank_rates").pluck().get()).toBe(1);
  });

  it("an undated reading late in the UTC evening falls on the next IST day, keyed by UTC hour", () => {
    insertBankRate(db, { ...base, bankId: "icici", publishedAt: null, fetchedAt: "2026-12-14T20:05:00.000Z", rate: 98 });
    expect(latestBankRate(db, "icici")).toEqual(expect.objectContaining({ publishedKey: "fetched:2026-12-14T20", day: "2026-12-15" }));
  });

  it("refuses a rate that is not a positive finite number", () => {
    for (const rate of [0, -1, NaN, Infinity]) {
      expect(() => insertBankRate(db, { ...base, publishedAt: null, fetchedAt: T, rate })).toThrow(RangeError);
    }
  });

  it("latestBankRates gives each bank's newest rate sheet", () => {
    insertBankRate(db, { ...base, publishedAt: "2026-12-14T09:07:34+05:30", fetchedAt: T, rate: 98.1 });
    insertBankRate(db, { ...base, publishedAt: "2026-12-14T14:00:00+05:30", fetchedAt: T, rate: 98.3 });
    insertBankRate(db, { ...base, bankId: "pnb", publishedAt: "2026-12-14", fetchedAt: T, rate: 97.5 });
    expect(latestBankRates(db).map((r) => [r.bankId, r.rate])).toEqual([["hdfc", 98.3], ["pnb", 97.5]]);
  });
});

describe("benchmark", () => {
  it("upsert replaces, latest and on-or-before pick the right date", () => {
    upsertBenchmark(db, { date: "2026-12-10", rate: 99.9, fetchedAt: T, runId: null });
    upsertBenchmark(db, { date: "2026-12-11", rate: 100.004, fetchedAt: T, runId: null });
    upsertBenchmark(db, { date: "2026-12-11", rate: 100.005, fetchedAt: "2026-12-14T05:00:00.000Z", runId: 7 });
    expect(latestBenchmark(db)).toEqual({ date: "2026-12-11", rate: 100.005, fetchedAt: "2026-12-14T05:00:00.000Z", runId: 7 });
    expect(benchmarkOnOrBefore(db, "2026-12-13")?.date).toBe("2026-12-11");
    expect(benchmarkOnOrBefore(db, "2026-12-10")?.date).toBe("2026-12-10");
    expect(benchmarkOnOrBefore(db, "2026-12-09")).toBeUndefined();
    expect(benchmarkCount(db)).toBe(2);
  });
  it("refuses a bad benchmark rate", () => {
    expect(() => upsertBenchmark(db, { date: "2026-12-10", rate: 0, fetchedAt: T, runId: null })).toThrow(RangeError);
  });
});

describe("getRateHistory", () => {
  it("returns one point per bank per IST day, the last of the day", () => {
    insertBankRate(db, { ...base, publishedAt: "2026-12-13T09:00:00+05:30", fetchedAt: "2026-12-13T04:00:00.000Z", rate: 97.9 });
    insertBankRate(db, { ...base, publishedAt: "2026-12-14T09:07:34+05:30", fetchedAt: T, rate: 98.1 });
    insertBankRate(db, { ...base, publishedAt: "2026-12-14T14:00:00+05:30", fetchedAt: T, rate: 98.3 });
    insertBankRate(db, { ...base, publishedAt: "2026-12-15T09:00:00+05:30", fetchedAt: T, rate: 98.4 });
    upsertBenchmark(db, { date: "2026-12-14", rate: 100.004, fetchedAt: T, runId: null });
    const h = getRateHistory(db, { sinceDate: "2026-12-14" });
    expect(h.banks.hdfc).toEqual([{ date: "2026-12-14", rate: 98.3 }, { date: "2026-12-15", rate: 98.4 }]);
    expect(h.benchmark).toEqual([{ date: "2026-12-14", rate: 100.004 }]);
    expect(h.collectingSince).toBe("2026-12-13T04:00:00.000Z");
  });
  it("is empty with collectingSince null on a new database", () => {
    expect(getRateHistory(db, { sinceDate: "2026-12-01" })).toEqual({ benchmark: [], banks: {}, collectingSince: null });
  });
});
