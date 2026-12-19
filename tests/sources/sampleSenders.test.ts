import { EUROPEAN_BANK_SENDERS } from "../../lib/sources/europeanBanks";
import {
  DEFAULT_SENDER,
  INTERMEDIARY_FEE_ESTIMATE,
  SAMPLE_SENDERS,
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
  const fee = (id: string, amount: number) => computeSenderAddOn(id, amount).feeFromCurrency;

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
