import { computeCombinedRoute, sortPairingGrid } from "../../lib/domain/routeRanking";

describe("computeCombinedRoute", () => {
  const benchmarkRate = 90;
  // Mirrors tests/costEngine.test.ts's baseQuote at amount=1000: fee=7,
  // fx_spread_bps=100 (1%), so effective_rate = 90 * 0.99 = 89.1.
  const receiver = { effectiveRate: 89.1, feeFromCurrency: 7 };
  // A bank wire in EUR: the Indian bank converts; no intermediary deduction.
  const wire = (feeFromCurrency: number, markupBps = 0) => ({
    feeFromCurrency,
    markupBps,
    convertsToInr: false,
    intermediaryFeeFromCurrency: 0,
  });

  it("adds nothing on top of the receiver's own numbers when the sender add-on is zero", () => {
    const result = computeCombinedRoute(1000, benchmarkRate, receiver, wire(0));
    expect(result.feeFromCurrency).toBeCloseTo(7, 5);
    expect(result.effectiveRate).toBeCloseTo(89.1, 5);
    expect(result.amountReceived).toBeCloseTo(88476.3, 5);
  });

  it("layers a sending bank's flat fee on top of the receiver's own cost", () => {
    const result = computeCombinedRoute(1000, benchmarkRate, receiver, wire(4.5));
    expect(result.feeFromCurrency).toBeCloseTo(11.5, 5);
    expect(result.amountReceived).toBeCloseTo(88075.35, 5);
  });

  it("stacks a sending bank's extra bps markup on top of the receiver's own spread", () => {
    // fee = 0, bps = 20 (0.2%) on top of the receiver's 1% spread
    const result = computeCombinedRoute(1000, benchmarkRate, receiver, wire(0, 20));
    // combined fraction-off = 1% + 0.2% = 1.2% -> effective rate = 90 * 0.988 = 88.92
    expect(result.effectiveRate).toBeCloseTo(88.92, 5);
    expect(result.amountReceived).toBeCloseTo(993 * 88.92, 5);
  });

  it("breaks the cost down into sender fee, receiver fee and rate markup", () => {
    // sender fee 16.55 (e.g. Deutsche Bank), receiver fee 7, receiver spread 1%
    const result = computeCombinedRoute(1000, benchmarkRate, receiver, wire(16.55));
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

describe("computeCombinedRoute: intermediary banks", () => {
  const benchmarkRate = 90;
  const receiver = { effectiveRate: 89.1, feeFromCurrency: 7 };

  it("takes the intermediary banks' deduction off before the receiving bank converts", () => {
    const result = computeCombinedRoute(1000, benchmarkRate, receiver, {
      feeFromCurrency: 11.55,
      markupBps: 0,
      convertsToInr: false,
      intermediaryFeeFromCurrency: 18.15,
    });
    expect(result.senderConverts).toBe(false);
    expect(result.intermediaryFeeFromCurrency).toBeCloseTo(18.15, 6);
    expect(result.feeFromCurrency).toBeCloseTo(11.55 + 18.15 + 7, 6);
    expect(result.netSendFromCurrency).toBeCloseTo(963.3, 6);
    expect(result.effectiveRate).toBeCloseTo(89.1, 6);
    expect(result.amountReceived).toBeCloseTo(963.3 * 89.1, 6);
  });
});

describe("computeCombinedRoute: a sender that converts to INR itself", () => {
  const benchmarkRate = 90;
  // The receiving bank's own rate and fee only apply to euros it converts.
  const receiver = { effectiveRate: 89.1, feeFromCurrency: 7 };
  const app = (feeFromCurrency: number, markupBps = 0) => ({
    feeFromCurrency,
    markupBps,
    convertsToInr: true,
    intermediaryFeeFromCurrency: 0,
  });

  it("uses the sender's rate, not the receiving bank's, and no receiving-bank fee", () => {
    const result = computeCombinedRoute(1000, benchmarkRate, receiver, app(6.19));
    expect(result.senderConverts).toBe(true);
    expect(result.receiverFeeFromCurrency).toBe(0);
    expect(result.feeFromCurrency).toBeCloseTo(6.19, 6);
    expect(result.effectiveRate).toBeCloseTo(90, 6);
    expect(result.amountReceived).toBeCloseTo(993.81 * 90, 6);
    expect(result.rateMarkupToCurrency).toBeCloseTo(0, 6);
  });

  it("applies the sender's own markup to the reference rate", () => {
    const result = computeCombinedRoute(1000, benchmarkRate, receiver, app(0, 20));
    expect(result.effectiveRate).toBeCloseTo(90 * 0.998, 6);
    expect(result.amountReceived).toBeCloseTo(1000 * 90 * 0.998, 6);
  });

  it("gives the same amount whichever Indian bank receives the rupees", () => {
    const a = computeCombinedRoute(1000, benchmarkRate, { effectiveRate: 89.1, feeFromCurrency: 7 }, app(6.19));
    const b = computeCombinedRoute(1000, benchmarkRate, { effectiveRate: 87, feeFromCurrency: 0 }, app(6.19));
    expect(a.amountReceived).toBeCloseTo(b.amountReceived, 6);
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
