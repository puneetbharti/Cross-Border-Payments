import { solveTransferAmount } from "../../lib/domain/transferAmount";

const permilleMin = (pm: number, min: number) => (p: number) => Math.max((p * pm) / 1000, min);

describe("solveTransferAmount", () => {
  it("nothing on top: the whole total is transferred", () => {
    expect(solveTransferAmount(1000, () => 0)).toBe(1000);
  });

  it("flat €10: 990", () => {
    expect(solveTransferAmount(1000, () => 10)).toBe(990);
  });

  it("1.5‰ min €10, in the minimum range: 990", () => {
    expect(solveTransferAmount(1000, permilleMin(1.5, 10))).toBe(990);
  });

  it("1.5‰ min €10 at €20,000: 19,970.04 (fee on the transfer, not the total)", () => {
    expect(solveTransferAmount(20000, permilleMin(1.5, 10))).toBe(19970.04);
  });

  it("fee cap: comdirect clamp(1.5‰, 7.90, 51.90) at €100,000 → 99,948.10", () => {
    expect(solveTransferAmount(100000, (p) => Math.min(Math.max((p * 1.5) / 1000, 7.9), 51.9))).toBe(99948.1);
  });

  it("fee step: ING (≤€500 €10, else max(1.5‰, €20)) at €515 → 500, leaving €5 unspent", () => {
    expect(solveTransferAmount(515, (p) => (p <= 500 ? 10 : Math.max((p * 1.5) / 1000, 20)))).toBe(500);
  });

  it("total below the minimum charge: 0", () => {
    expect(solveTransferAmount(5, () => 10)).toBe(0);
  });
});
