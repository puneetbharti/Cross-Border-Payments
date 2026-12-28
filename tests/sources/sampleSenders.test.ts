import { EUROPEAN_BANKS, EUROPEAN_BANK_SENDERS } from "../../lib/sources/europeanBanks";
import { computeCombinedRoute } from "../../lib/domain/routeRanking";
import {
  DEFAULT_SENDER,
  INTERMEDIARY_FEE_ESTIMATE,
  SAMPLE_SENDERS,
  chargeOptionAvailability,
  computeSenderAddOn,
  getAllSenders,
} from "../../lib/sources/sampleSenders";

describe("sampleSenders", () => {
  it("has no generic 'direct bank wire' sender: every option is a real bank or app", () => {
    expect(getAllSenders().map((s) => s.id)).not.toContain("direct");
    expect(() => computeSenderAddOn("direct", 1000)).toThrow();
  });

  it("DEFAULT_SENDER is a real, published bank", () => {
    expect(DEFAULT_SENDER.tag).toBe("published");
    expect(getAllSenders()[0]).toEqual(DEFAULT_SENDER);
  });

  it("every entry in SAMPLE_SENDERS is tagged sample", () => {
    expect(SAMPLE_SENDERS.length).toBeGreaterThan(0);
    expect(SAMPLE_SENDERS.every((s) => s.tag === "sample")).toBe(true);
  });

  it("no made-up German banks remain among the samples", () => {
    expect(SAMPLE_SENDERS.map((s) => s.id)).toEqual(["wise", "revolut"]);
  });

  it("getAllSenders: published European banks, then samples", () => {
    expect(getAllSenders()).toEqual([...EUROPEAN_BANK_SENDERS, ...SAMPLE_SENDERS]);
  });

  it("Wise: 0.619% fee, as Wise's own comparison showed for €1,000 on 19 Dec 2026", () => {
    expect(computeSenderAddOn("wise", 1000).feeFromCurrency).toBeCloseTo(6.19, 5);
  });

  it("Wise and Revolut convert to INR themselves: no intermediary banks, no Indian bank conversion", () => {
    for (const id of ["wise", "revolut"]) {
      const addOn = computeSenderAddOn(id, 1000);
      expect(addOn.convertsToInr).toBe(true);
      expect(addOn.intermediaryFeeFromCurrency).toBe(0);
    }
  });

  it("throws for an unknown sender id", () => {
    expect(() => computeSenderAddOn("not-a-real-sender", 1000)).toThrow();
  });
});

// Fees from each bank's own Preis- und Leistungsverzeichnis: online
// (beleglos) SHARE transfer in EUR to a non-EEA country (Drittstaat).
describe("European banks' published fees for a EUR transfer to India", () => {
  // The price list's fee for a transfer of `amount` (the SHA fee function).
  const fee = (id: string, amount: number) => EUROPEAN_BANKS.find((b) => b.id === id)!.fee(amount);

  it("every European bank is tagged published, names its country and cites its price list", () => {
    expect(EUROPEAN_BANK_SENDERS.map((s) => [s.id, s.country])).toEqual([
      ["deutsche-bank", "Germany"], ["postbank", "Germany"], ["commerzbank", "Germany"],
      ["comdirect", "Germany"], ["ing", "Germany"], ["santander", "Germany"],
      ["kbc", "Belgium"], ["boursobank", "France"], ["credit-agricole-aquitaine", "France"],
    ]);
    for (const s of EUROPEAN_BANK_SENDERS) {
      expect(s.tag).toBe("published");
      expect(s.source?.url).toMatch(/^https:\/\//);
      expect(s.source?.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("no European bank adds an FX markup: the EUR is converted by the Indian bank", () => {
    for (const s of EUROPEAN_BANK_SENDERS) {
      const addOn = computeSenderAddOn(s.id, 5000);
      expect(addOn.markupBps).toBe(0);
      expect(addOn.convertsToInr).toBe(false);
    }
  });

  it("every European bank wire carries the estimated intermediary-bank deduction", () => {
    for (const s of EUROPEAN_BANK_SENDERS) {
      expect(computeSenderAddOn(s.id, 1000).intermediaryFeeFromCurrency).toBe(INTERMEDIARY_FEE_ESTIMATE.feeFromCurrency);
    }
  });

  it("the intermediary estimate is KBC's published correspondent charge for India, €18.15", () => {
    expect(INTERMEDIARY_FEE_ESTIMATE.feeFromCurrency).toBe(18.15);
    expect(INTERMEDIARY_FEE_ESTIMATE.source.url).toMatch(/^https:\/\/multimediafiles\.kbcgroup\.eu\//);
  });

  it("Deutsche Bank: 1.5‰, min €10, plus €1.55 SWIFT", () => {
    expect(fee("deutsche-bank", 1000)).toBeCloseTo(11.55, 6); // 1.5 < 10 → min
    expect(fee("deutsche-bank", 10000)).toBeCloseTo(16.55, 6); // 15 + 1.55
  });

  it("Postbank: 1.5‰, min €8", () => {
    expect(fee("postbank", 1000)).toBeCloseTo(8, 6);
    expect(fee("postbank", 10000)).toBeCloseTo(15, 6);
  });

  it("Commerzbank: €2.50 plus €10 under €250, else 1.5‰ min €12.50", () => {
    expect(fee("commerzbank", 200)).toBeCloseTo(12.5, 6);
    expect(fee("commerzbank", 1000)).toBeCloseTo(15, 6);
    expect(fee("commerzbank", 10000)).toBeCloseTo(17.5, 6);
  });

  it("comdirect: 0.15%, min €7.90, max €51.90", () => {
    expect(fee("comdirect", 1000)).toBeCloseTo(7.9, 6);
    expect(fee("comdirect", 10000)).toBeCloseTo(15, 6);
    expect(fee("comdirect", 50000)).toBeCloseTo(51.9, 6);
  });

  it("ING: €10 up to €500, else 1.5‰ min €20", () => {
    expect(fee("ing", 500)).toBeCloseTo(10, 6);
    expect(fee("ing", 1000)).toBeCloseTo(20, 6);
    expect(fee("ing", 20000)).toBeCloseTo(30, 6);
  });

  it("Santander: €6 up to €100, else 1.5‰ min €12; plus 0.25‰ courtage min €2.50", () => {
    expect(fee("santander", 100)).toBeCloseTo(8.5, 6);
    expect(fee("santander", 1000)).toBeCloseTo(14.5, 6);
    expect(fee("santander", 20000)).toBeCloseTo(35, 6); // 30 + 5
  });

  it("KBC: free via KBC Mobile/Touch up to €1,500, else 0.121% min €9.68 max €145.20", () => {
    expect(fee("kbc", 1500)).toBeCloseTo(0, 6);
    expect(fee("kbc", 2000)).toBeCloseTo(9.68, 6); // 2.42 < min
    expect(fee("kbc", 20000)).toBeCloseTo(24.2, 6);
    expect(fee("kbc", 200000)).toBeCloseTo(145.2, 6);
  });

  it("BoursoBank: flat €20 for a non-SEPA transfer in euros", () => {
    expect(fee("boursobank", 100)).toBe(20);
    expect(fee("boursobank", 50000)).toBe(20);
  });

  it("Crédit Agricole Aquitaine (online): 0.08% min €16.70 max €48.10", () => {
    expect(fee("credit-agricole-aquitaine", 1000)).toBeCloseTo(16.7, 6);
    expect(fee("credit-agricole-aquitaine", 30000)).toBeCloseTo(24, 6);
    expect(fee("credit-agricole-aquitaine", 100000)).toBeCloseTo(48.1, 6);
  });
});

describe("computeSenderAddOn: charge options", () => {
  const receiver = { effectiveRate: 89.1, feeFromCurrency: 7 };

  it("defaults to SHA and matches today's figures", () => {
    const addOn = computeSenderAddOn("deutsche-bank", 1000);
    expect(addOn).toMatchObject({
      chargeOption: "SHA",
      feeFromCurrency: 11.55,
      intermediaryFeeFromCurrency: 18.15,
      senderFeeDeducted: false,
      intermediaryPaidUpFront: false,
      intermediaryIsEstimate: true,
    });
    expect(addOn.transferAmountFromCurrency).toBeCloseTo(988.45, 6);
  });

  it("OUR at KBC uses its published surcharge", () => {
    const addOn = computeSenderAddOn("kbc", 2000, "OUR");
    if ("unavailable" in addOn) throw new Error("KBC OUR should be available");
    expect(addOn).toMatchObject({
      chargeOption: "OUR",
      feeFromCurrency: 9.68,
      intermediaryFeeFromCurrency: 18.15,
      intermediaryPaidUpFront: true,
      intermediaryIsEstimate: false,
      senderFeeDeducted: false,
    });
    expect(addOn.transferAmountFromCurrency).toBeCloseTo(2000 - 9.68 - 18.15, 6);
  });

  it("OUR at a bank that bills intermediaries afterwards uses the estimate", () => {
    const addOn = computeSenderAddOn("postbank", 1000, "OUR");
    if ("unavailable" in addOn) throw new Error("Postbank OUR should be available");
    expect(addOn.intermediaryIsEstimate).toBe(true);
    expect(addOn.intermediaryFeeFromCurrency).toBe(INTERMEDIARY_FEE_ESTIMATE.feeFromCurrency);
    expect(addOn.intermediaryPaidUpFront).toBe(true);
    expect(addOn.transferAmountFromCurrency).toBeCloseTo(1000 - 8 - 18.15, 6);
  });

  it("BEN deducts the bank's fee from the whole total", () => {
    const addOn = computeSenderAddOn("deutsche-bank", 1000, "BEN");
    if ("unavailable" in addOn) throw new Error("Deutsche Bank BEN should be available");
    expect(addOn).toMatchObject({
      chargeOption: "BEN",
      transferAmountFromCurrency: 1000,
      feeFromCurrency: 11.55,
      senderFeeDeducted: true,
      intermediaryFeeFromCurrency: 18.15,
      intermediaryPaidUpFront: false,
      intermediaryIsEstimate: true,
    });
  });

  it("an option the bank doesn't price returns unavailable", () => {
    expect(computeSenderAddOn("commerzbank", 1000, "OUR")).toEqual({ unavailable: "not_published" });
    expect(computeSenderAddOn("commerzbank", 1000, "BEN")).toEqual({ unavailable: "not_published" });
  });

  it("chargeOptionAvailability: per bank, and null for apps", () => {
    expect(chargeOptionAvailability("commerzbank")).toEqual({ SHA: "available", OUR: "not_published", BEN: "not_published" });
    expect(chargeOptionAvailability("deutsche-bank")).toEqual({ SHA: "available", OUR: "available", BEN: "available" });
    expect(chargeOptionAvailability("kbc")).toEqual({ SHA: "available", OUR: "available", BEN: "not_published" });
    expect(chargeOptionAvailability("wise")).toBeNull();
    expect(chargeOptionAvailability("revolut")).toBeNull();
  });

  it("Wise and Revolut ignore the option", () => {
    for (const id of ["wise", "revolut"]) {
      expect(computeSenderAddOn(id, 1000, "OUR")).toEqual(computeSenderAddOn(id, 1000));
      expect(computeSenderAddOn(id, 1000).chargeOption).toBeNull();
      expect(computeSenderAddOn(id, 1000).transferAmountFromCurrency).toBe(1000);
    }
  });

  it("ING at €515 SHA pays €510 in total: the fee step leaves €5 unspent", () => {
    const route = computeCombinedRoute(515, 90, receiver, computeSenderAddOn("ing", 515));
    expect(route.transferAmountFromCurrency).toBe(500);
    expect(route.totalPaidFromCurrency).toBeCloseTo(510, 6);
    expect(route.unspentFromCurrency).toBeCloseTo(5, 6);
  });

  it("rounding to the cent is not a fee step: nothing counts as unspent", () => {
    for (const [id, total, option] of [
      ["deutsche-bank", 6755, "SHA"],
      ["deutsche-bank", 6982, "SHA"],
      ["comdirect", 5464, "OUR"],
      ["kbc", 9768, "SHA"],
    ] as const) {
      const addOn = computeSenderAddOn(id, total, option);
      if ("unavailable" in addOn) throw new Error(`${id} ${option}`);
      const route = computeCombinedRoute(total, 90, receiver, addOn);
      expect(route.totalPaidFromCurrency).toBeGreaterThan(total - 0.015);
      expect(route.unspentFromCurrency).toBe(0);
    }
  });

  it("SHA fees are charged on the transfer, not the total", () => {
    // Deutsche Bank at €20,000: P + 1.5‰·P + 1.55 = 20,000 → P = 19,968.50
    const addOn = computeSenderAddOn("deutsche-bank", 20000);
    expect(addOn.transferAmountFromCurrency).toBeCloseTo(19968.5, 2);
    expect(addOn.feeFromCurrency).toBeCloseTo(19968.5 * 0.0015 + 1.55, 2);
  });
});
