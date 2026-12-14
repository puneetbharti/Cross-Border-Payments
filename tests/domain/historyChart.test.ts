import { dateRange, niceTicks, valueAt } from "../../lib/domain/historyChart";

describe("historyChart helpers", () => {
  it("dateRange lists every calendar day, inclusive", () => {
    expect(dateRange("2026-11-29", "2026-12-02")).toEqual(["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]);
    expect(dateRange("2026-12-02", "2026-12-01")).toEqual([]);
  });

  it("niceTicks spans the data with round steps", () => {
    expect(niceTicks(97.54, 100.004, 5)).toEqual([97.5, 98, 98.5, 99, 99.5, 100, 100.5]);
    expect(niceTicks(99, 99, 5)).toEqual([98.4, 98.6, 98.8, 99, 99.2, 99.4, 99.6]); // flat data still gets a ±0.5 range
  });

  it("valueAt finds a series' value on a date, or undefined", () => {
    const s = [{ date: "2026-12-10", rate: 98 }, { date: "2026-12-11", rate: 99 }];
    expect(valueAt(s, "2026-12-11")).toBe(99);
    expect(valueAt(s, "2026-12-12")).toBeUndefined();
  });
});
