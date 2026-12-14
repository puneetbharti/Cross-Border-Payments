import { openKvDb } from "../lib/sqliteKv";
import {
  backfillBenchmark,
  getRateHistory,
  recordBankRate,
  recordBenchmark,
  recordSnapshot,
} from "../lib/rateHistory";

const fresh = () => openKvDb(":memory:");

describe("rateHistory: recording", () => {
  it("records a bank's rate once per published rate sheet, however often it is fetched", () => {
    const db = fresh();
    const obs = { bankId: "pnb", rate: 99.32, publishedAt: "2026-12-11T16:00:00+05:30", fetchedAt: "2026-12-13T10:00:00.000Z" };
    recordBankRate(db, obs);
    recordBankRate(db, { ...obs, fetchedAt: "2026-12-13T11:00:00.000Z" });
    const h = getRateHistory(db, { sinceDate: "2026-12-01" });
    expect(h.banks.pnb).toEqual([{ date: "2026-12-11", rate: 99.32 }]);
  });

  it("without a published date, records at most one point per hour of fetching", () => {
    const db = fresh();
    recordBankRate(db, { bankId: "sbi", rate: 97, publishedAt: null, fetchedAt: "2026-12-13T10:05:00.000Z" });
    recordBankRate(db, { bankId: "sbi", rate: 97.1, publishedAt: null, fetchedAt: "2026-12-13T10:55:00.000Z" });
    recordBankRate(db, { bankId: "sbi", rate: 97.2, publishedAt: null, fetchedAt: "2026-12-13T11:05:00.000Z" });
    const rows = db.prepare("SELECT COUNT(*) AS n FROM bank_rate_history").get() as { n: number };
    expect(rows.n).toBe(2);
  });

  it("ignores rates that are not finite positive numbers", () => {
    const db = fresh();
    recordBankRate(db, { bankId: "x", rate: NaN, publishedAt: null, fetchedAt: "2026-12-13T10:00:00.000Z" });
    recordBenchmark(db, { date: "2026-12-11", rate: 0 });
    const h = getRateHistory(db, { sinceDate: "2026-01-01" });
    expect(h.banks).toEqual({});
    expect(h.benchmark).toEqual([]);
  });

  it("keeps one benchmark point per ECB date, latest value winning", () => {
    const db = fresh();
    recordBenchmark(db, { date: "2026-12-11", rate: 100.1 });
    recordBenchmark(db, { date: "2026-12-11", rate: 100.0040 });
    expect(getRateHistory(db, { sinceDate: "2026-12-01" }).benchmark).toEqual([{ date: "2026-12-11", rate: 100.004 }]);
  });
});

describe("rateHistory: reading a daily series", () => {
  it("takes each bank's last rate of each India day, in date order", () => {
    const db = fresh();
    // ICICI updates several times a day; the chart shows the day's last rate.
    recordBankRate(db, { bankId: "icici", rate: 97.5, publishedAt: "2026-12-11T09:00:00+05:30", fetchedAt: "2026-12-11T04:00:00.000Z" });
    recordBankRate(db, { bankId: "icici", rate: 97.98, publishedAt: "2026-12-11T14:54:52+05:30", fetchedAt: "2026-12-11T10:00:00.000Z" });
    recordBankRate(db, { bankId: "icici", rate: 98.2, publishedAt: "2026-12-12T10:00:00+05:30", fetchedAt: "2026-12-12T05:00:00.000Z" });
    recordBankRate(db, { bankId: "icici", rate: 96, publishedAt: "2026-12-10T10:00:00+05:30", fetchedAt: "2026-12-10T05:00:00.000Z" });
    expect(getRateHistory(db, { sinceDate: "2026-12-11" }).banks.icici).toEqual([
      { date: "2026-12-11", rate: 97.98 },
      { date: "2026-12-12", rate: 98.2 },
    ]);
  });

  it("dates a point by the India calendar day, not UTC", () => {
    const db = fresh();
    // 20:00 UTC on the 11th is 01:30 on the 12th in India.
    recordBankRate(db, { bankId: "sbi", rate: 97, publishedAt: null, fetchedAt: "2026-12-11T20:00:00.000Z" });
    expect(getRateHistory(db, { sinceDate: "2026-12-01" }).banks.sbi).toEqual([{ date: "2026-12-12", rate: 97 }]);
  });

  it("uses a date-only published date as that day", () => {
    const db = fresh();
    recordBankRate(db, { bankId: "canara", rate: 99.1125, publishedAt: "2026-12-11", fetchedAt: "2026-12-13T10:00:00.000Z" });
    expect(getRateHistory(db, { sinceDate: "2026-12-01" }).banks.canara).toEqual([{ date: "2026-12-11", rate: 99.1125 }]);
  });

  it("reports when collection started", () => {
    const db = fresh();
    expect(getRateHistory(db, { sinceDate: "2026-12-01" }).collectingSince).toBeNull();
    recordBankRate(db, { bankId: "pnb", rate: 99, publishedAt: "2026-12-11T16:00:00+05:30", fetchedAt: "2026-12-13T10:00:00.000Z" });
    recordBankRate(db, { bankId: "hdfc", rate: 97, publishedAt: "2026-12-11T13:00:00+05:30", fetchedAt: "2026-12-12T10:00:00.000Z" });
    expect(getRateHistory(db, { sinceDate: "2026-12-01" }).collectingSince).toBe("2026-12-12T10:00:00.000Z");
  });
});

describe("rateHistory: benchmark backfill", () => {
  it("fills past ECB reference rates from a date-range response", async () => {
    const db = fresh();
    const urls: string[] = [];
    const n = await backfillBenchmark(db, {
      fromDate: "2026-11-13",
      toDate: "2026-12-13",
      fetchFn: async (url) => {
        urls.push(url);
        return {
          ok: true,
          json: async () => ({ rates: { "2026-11-13": { INR: 104.1575 }, "2026-11-16": { INR: 103.452 } } }),
        };
      },
    });
    expect(n).toBe(2);
    expect(urls).toEqual(["https://api.frankfurter.dev/v1/2026-11-13..2026-12-13?from=EUR&to=INR"]);
    expect(getRateHistory(db, { sinceDate: "2026-11-01" }).benchmark).toEqual([
      { date: "2026-11-13", rate: 104.1575 },
      { date: "2026-11-16", rate: 103.452 },
    ]);
  });

  it("throws on a failed response rather than recording nothing silently", async () => {
    const db = fresh();
    await expect(
      backfillBenchmark(db, {
        fromDate: "2026-11-13",
        toDate: "2026-12-13",
        fetchFn: async () => ({ ok: false, json: async () => ({}) }),
      })
    ).rejects.toThrow();
  });
});

describe("rateHistory: recordSnapshot", () => {
  const quote = (id: string, rate: number) => ({
    provider_id: id,
    quoted_rate: rate,
    published_at: "2026-12-11T16:00:00+05:30",
    fetched_at: "2026-12-13T10:00:00.000Z",
  });

  it("records the fresh benchmark and fresh bank quotes, skipping stale ones", () => {
    const db = fresh();
    recordSnapshot(db, {
      benchmark: { rate: 100.004, asOf: "2026-12-11", stale: false },
      quotes: [
        { quote: quote("pnb", 99.32), stale: false },
        { quote: quote("sbi", 97), stale: true }, // an old copy served on a failed fetch
      ],
    });
    const h = getRateHistory(db, { sinceDate: "2026-12-01" });
    expect(h.benchmark).toEqual([{ date: "2026-12-11", rate: 100.004 }]);
    expect(Object.keys(h.banks)).toEqual(["pnb"]);
  });

  it("does not record a stale benchmark", () => {
    const db = fresh();
    recordSnapshot(db, { benchmark: { rate: 100, asOf: "2026-12-11", stale: true }, quotes: [] });
    expect(getRateHistory(db, { sinceDate: "2026-12-01" }).benchmark).toEqual([]);
  });
});
