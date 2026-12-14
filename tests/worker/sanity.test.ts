import { AGREE_WITHIN, MAX_MARKUP_MOVE, RANGE, checkReading } from "../../worker/sanity";

describe("checkReading (ECB 100)", () => {
  it("uses the spec's thresholds", () => {
    expect(RANGE).toEqual({ min: 0.95, max: 1.01 });
    expect(MAX_MARKUP_MOVE).toBe(0.015);
    expect(AGREE_WITHIN).toBe(0.003);
  });

  it("accepts a normal reading", () => {
    expect(checkReading(98.1, 100, null)).toEqual({ ok: true, markup: expect.closeTo(0.019, 6) });
  });

  it("range is 95%..101% inclusive", () => {
    expect(checkReading(95, 100, null).ok).toBe(true);
    expect(checkReading(101, 100, null).ok).toBe(true);
    expect(checkReading(94.9, 100, null)).toEqual(expect.objectContaining({ ok: false, kind: "range", reason: expect.stringMatching(/^range:/) }));
    expect(checkReading(101.1, 100, null)).toEqual(expect.objectContaining({ ok: false, kind: "range" }));
  });

  it("compares markups, not rates, so a market move passes", () => {
    expect(checkReading(102.9, 105, { rate: 98, benchmarkRate: 100 }).ok).toBe(true);
    expect(checkReading(96, 100, { rate: 98, benchmarkRate: 100 })).toEqual(
      expect.objectContaining({ ok: false, kind: "jump", markup: expect.closeTo(0.04, 6), reason: expect.stringMatching(/^jump:/) })
    );
    expect(checkReading(96.6, 100, { rate: 98, benchmarkRate: 100 }).ok).toBe(true); // moved 1.4 points
  });
});
