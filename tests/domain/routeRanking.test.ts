import { computeCombinedRoute, sortPairingGrid } from "../../lib/domain/routeRanking";

describe("computeCombinedRoute", () => {
  const benchmarkRate = 90;
  // Mirrors tests/costEngine.test.ts's baseQuote at amount=1000: fee=7,
  // fx_spread_bps=100 (1%), so effective_rate = 90 * 0.99 = 89.1.
  const receiver = { effectiveRate: 89.1, feeFromCurrency: 7 };

  it("adds nothing on top of the receiver's own numbers when the sender add-on is zero", () => {
    const result = computeCombinedRoute(1000, benchmarkRate, receiver, { feeFromCurrency: 0, markupBps: 0 });
    expect(result.feeFromCurrency).toBeCloseTo(7, 5);
    expect(result.effectiveRate).toBeCloseTo(89.1, 5);
    expect(result.amountReceived).toBeCloseTo(88476.3, 5);
  });

  it("layers a sample sender's flat fee and bps markup on top of the receiver's own cost", () => {
    // Wise-like sender: fee = 1000 * 0.45% = 4.5, bps = 0
    const result = computeCombinedRoute(1000, benchmarkRate, receiver, { feeFromCurrency: 4.5, markupBps: 0 });
    expect(result.feeFromCurrency).toBeCloseTo(11.5, 5);
    expect(result.amountReceived).toBeCloseTo(88075.35, 5);
  });

  it("stacks a sender's extra bps markup on top of the receiver's own spread", () => {
    // Revolut-like sender: fee = 0, bps = 20 (0.2%) on top of the receiver's 1% spread
    const result = computeCombinedRoute(1000, benchmarkRate, receiver, { feeFromCurrency: 0, markupBps: 20 });
    // combined fraction-off = 1% + 0.2% = 1.2% -> effective rate = 90 * 0.988 = 88.92
    expect(result.effectiveRate).toBeCloseTo(88.92, 5);
    expect(result.amountReceived).toBeCloseTo(993 * 88.92, 5);
  });

  it("breaks the cost down into sender fee, receiver fee and rate markup", () => {
    // sender fee 16.55 (e.g. Deutsche Bank), receiver fee 7, receiver spread 1%
    const result = computeCombinedRoute(1000, benchmarkRate, receiver, { feeFromCurrency: 16.55, markupBps: 0 });
    expect(result.senderFeeFromCurrency).toBeCloseTo(16.55, 6);
    expect(result.receiverFeeFromCurrency).toBeCloseTo(7, 6);
    expect(result.feeFromCurrency).toBeCloseTo(23.55, 6);
    // what arrives at the receiving bank, before conversion
    expect(result.netSendFromCurrency).toBeCloseTo(976.45, 6);
    // the rate markup is charged on the converted amount: 976.45 * (90 - 89.1)
    expect(result.rateMarkupToCurrency).toBeCloseTo(976.45 * 0.9, 6);
    // the parts add up: benchmark value of the full amount minus every cost
    const feesInInr = result.feeFromCurrency * benchmarkRate;
    expect(1000 * benchmarkRate - feesInInr - result.rateMarkupToCurrency).toBeCloseTo(result.amountReceived, 6);
  });
});

describe("sortPairingGrid", () => {
  const amounts: Record<string, number> = {
    "a:x": 100, "a:y": 90,
    "b:x": 120, "b:y": 110, // b is the best sender
    "c:x": 100, "c:y": 90, // c ties with a
  };
  const get = (s: string, r: string) => amounts[`${s}:${r}`];

  it("orders senders by the most that arrives through them, best first", () => {
    expect(sortPairingGrid(["a", "b", "c"], ["y", "x"], get).senders).toEqual(["b", "a", "c"]);
  });

  it("keeps the given order for ties", () => {
    expect(sortPairingGrid(["c", "b", "a"], ["x", "y"], get).senders).toEqual(["b", "c", "a"]);
  });

  it("orders receivers by what arrives from the best sender, best first", () => {
    expect(sortPairingGrid(["a", "b", "c"], ["y", "x"], get).receivers).toEqual(["x", "y"]);
  });
});
