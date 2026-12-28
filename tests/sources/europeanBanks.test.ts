import {
  EUROPEAN_BANKS,
  type BenPrice,
  type EuropeanBank,
  type OurPrice,
} from "../../lib/sources/europeanBanks";

const bank = (id: string): EuropeanBank => {
  const b = EUROPEAN_BANKS.find((x) => x.id === id);
  if (!b) throw new Error(`no bank ${id}`);
  return b;
};
const our = (id: string) => bank(id).our as OurPrice;
const ben = (id: string) => bank(id).ben as BenPrice;
const publishedSurcharge = (id: string) => {
  const s = our(id).surcharge;
  if (s.kind !== "published") throw new Error(`${id}: surcharge is ${s.kind}`);
  return s.fee;
};

describe("OUR and BEN prices", () => {
  it("every bank declares our and ben", () => {
    for (const b of EUROPEAN_BANKS) {
      for (const v of [b.our, b.ben]) {
        if (typeof v === "string") {
          expect(["not_offered", "not_published"]).toContain(v);
        } else {
          expect(typeof v.fee).toBe("function");
          expect(v.source).toBeDefined();
        }
      }
    }
  });

  it("every published OUR/BEN price cites a price list on the bank's own site", () => {
    for (const b of EUROPEAN_BANKS) {
      for (const v of [b.our, b.ben]) {
        if (typeof v === "string") continue;
        expect(new URL(v.source.url).host).toBe(new URL(b.source!.url).host);
        expect(v.source.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
    }
  });

  it("the SHA fees are unchanged", () => {
    const at1000 = Object.fromEntries(EUROPEAN_BANKS.map((b) => [b.id, b.fee(1000)]));
    expect(at1000).toEqual({
      "deutsche-bank": 11.55,
      postbank: 8,
      commerzbank: 15,
      comdirect: 7.9,
      ing: 20,
      santander: 14.5,
      kbc: 0,
      boursobank: 20,
      "credit-agricole-aquitaine": 16.7,
    });
  });

  // Volle Entgeltübernahme (OUR): 1,5 ‰, mind. 10,00 EUR, zzgl. Porto/SWIFT
  // 1,55 EUR, zzgl. Fremdspesenpauschale (Fixpreis) 25,00 EUR.
  it("Deutsche Bank OUR: SHA fee plus a fixed €25 for other banks", () => {
    expect(our("deutsche-bank").fee(1000)).toBe(11.55);
    expect(our("deutsche-bank").fee(20000)).toBeCloseTo(31.55, 10);
    expect(publishedSurcharge("deutsche-bank")(1000)).toBe(25);
    expect(publishedSurcharge("deutsche-bank")(20000)).toBe(25);
  });

  // BEN: "das von der Bank in Abzug gebrachte Entgelt entspricht dem Entgelt
  // einer SHARE-Überweisung".
  it("Deutsche Bank BEN deducts the SHA fee", () => {
    expect(ben("deutsche-bank").fee(1000)).toBe(11.55);
    expect(ben("deutsche-bank").fee(20000)).toBeCloseTo(31.55, 10);
  });

  it("Postbank OUR: its own fee, other banks' charges billed afterwards", () => {
    expect(our("postbank").fee(1000)).toBe(8);
    expect(our("postbank").fee(10000)).toBe(15);
    expect(our("postbank").surcharge).toEqual({ kind: "billed_afterwards" });
  });

  it("Postbank BEN deducts the SHA fee", () => {
    expect(ben("postbank").fee(1000)).toBe(8);
    expect(ben("postbank").fee(10000)).toBe(15);
  });

  // OUR-Entgelte 0,15 % (mind. 7,90 EUR, max. 51,90 EUR) zzgl. Beträge unter
  // 250 EUR 10 EUR, Beträge ab 250 EUR 0,15 % (mind. 12,50 EUR).
  it("comdirect OUR: own fee plus a published surcharge for other banks", () => {
    expect(our("comdirect").fee(1000)).toBe(7.9);
    expect(our("comdirect").fee(100000)).toBe(51.9);
    expect(publishedSurcharge("comdirect")(200)).toBe(10);
    expect(publishedSurcharge("comdirect")(1000)).toBe(12.5);
    expect(publishedSurcharge("comdirect")(20000)).toBe(30);
  });

  // BEN-Entgelte (werden dem Empfänger belastet): unter 250 EUR 12,50 EUR;
  // ab 250 EUR 0,15 % (mind. 12,50 EUR).
  it("comdirect BEN", () => {
    expect(ben("comdirect").fee(200)).toBe(12.5);
    expect(ben("comdirect").fee(1000)).toBe(12.5);
    expect(ben("comdirect").fee(20000)).toBe(30);
  });

  // OUR: "Entgelte SHARE-Überweisung zzgl. anfallender Fremdbankentgelte …
  // werden dem Auftraggeber betragsgenau nachbelastet."
  it("Santander OUR: SHA fees, other banks' charges billed afterwards", () => {
    expect(our("santander").fee(1000)).toBe(14.5);
    expect(our("santander").surcharge).toEqual({ kind: "billed_afterwards" });
  });

  // Correspondentkosten India 18,15 euro, only with OUR; none via KBC
  // Mobile/Touch up to 1 500 euro.
  it("KBC OUR: published correspondent charge for India, waived up to €1,500 in the app", () => {
    expect(our("kbc").fee(1000)).toBe(0);
    expect(our("kbc").fee(2000)).toBe(9.68);
    expect(publishedSurcharge("kbc")(1000)).toBe(0);
    expect(publishedSurcharge("kbc")(2000)).toBe(18.15);
  });

  // "Option OUR gratuit. Le montant envoyé par le donneur d'ordre sera reçu
  // sans frais supplémentaire à la charge du bénéficiaire."
  it("BoursoBank OUR: €20 and the OUR option is free", () => {
    expect(our("boursobank").fee(1000)).toBe(20);
    expect(publishedSurcharge("boursobank")(1000)).toBe(0);
  });

  it("options a price list doesn't price are not published", () => {
    expect(bank("commerzbank").our).toBe("not_published");
    expect(bank("commerzbank").ben).toBe("not_published");
    expect(bank("ing").our).toBe("not_published");
    expect(bank("ing").ben).toBe("not_published");
    expect(bank("santander").ben).toBe("not_published");
    expect(bank("kbc").ben).toBe("not_published");
    expect(bank("boursobank").ben).toBe("not_published");
    expect(bank("credit-agricole-aquitaine").our).toBe("not_published");
    expect(bank("credit-agricole-aquitaine").ben).toBe("not_published");
  });
});
