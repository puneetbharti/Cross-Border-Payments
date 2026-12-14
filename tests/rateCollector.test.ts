import { collectorIntervalMs } from "../lib/rateCollector";

jest.mock("../lib/rateService", () => ({ db: {}, loadRates: jest.fn(), BENCHMARK_FETCH_TIMEOUT_MS: 8000 }));

describe("collectorIntervalMs", () => {
  it("defaults to hourly", () => {
    expect(collectorIntervalMs(undefined)).toBe(60 * 60_000);
    expect(collectorIntervalMs("")).toBe(60 * 60_000);
    expect(collectorIntervalMs("not a number")).toBe(60 * 60_000);
  });
  it("0 turns the collector off", () => {
    expect(collectorIntervalMs("0")).toBe(0);
  });
  it("never runs faster than every 10 minutes", () => {
    expect(collectorIntervalMs("1")).toBe(10 * 60_000);
    expect(collectorIntervalMs("30")).toBe(30 * 60_000);
  });
});
