// "Sending from" options: the bank or app a customer in Europe sends from.
//
// - EUROPEAN_BANK_SENDERS ("published"): real euro-area banks, with the fee
//   each publishes in its own price list (Preis- und Leistungsverzeichnis,
//   tarievenmededeling, brochure tarifaire) for an online transfer in EUR to a
//   bank outside the EEA/SEPA zone (India), with SHA/SHARE fee split. The EUR
//   arrives in India and the Indian bank converts it at its own card rate, so
//   no sender-side FX markup is added. Under SHA, correspondent/intermediary
//   banks may still deduct their own charges from the amount in transit; no
//   bank publishes those in advance. These are static price-list figures:
//   re-check them when `source.asOf` gets old.
// - SAMPLE_SENDERS ("sample"): illustrative placeholders ported from the
//   design mockup (Design/Landing v2-html/). Not sourced from the provider —
//   must stay visibly marked as such wherever rendered.

export interface SampleSender {
  id: string;
  name: string;
  kind: string;
  tag: "published" | "sample";
  // Where the sending account is held, for "published" entries.
  country?: string;
  // For "published" entries: the price list the fee was read from.
  source?: { url: string; asOf: string };
}

const permille = (amount: number, perMille: number) => (amount * perMille) / 1000;
const clamp = (x: number, min: number, max: number) => Math.min(Math.max(x, min), max);

interface SenderFeeFn {
  (amountFromCurrency: number): number;
}

interface EuropeanBank extends SampleSender {
  fee: SenderFeeFn;
}

const EUROPEAN_BANKS: EuropeanBank[] = [
  {
    // §2.2 Überweisungsausgänge in Drittstaaten, Entgeltteilung (SHARE),
    // beleglos: 1,5 ‰, mind. 10,00 EUR, zzgl. Porto/SWIFT 1,55 EUR. Applies
    // "soweit sich diese nicht aus … Persönliche Konten ergeben": some
    // account models may price differently.
    id: "deutsche-bank",
    name: "Deutsche Bank",
    kind: "Bank wire",
    country: "Germany",
    tag: "published",
    source: {
      url: "https://www.deutsche-bank.de/dam/deutschebank/de/shared/pdf/kontakt-und-service/preis-und-leistungsverzeichnis-der-deutsche-bank-ag.pdf",
      asOf: "2026-10-01",
    },
    fee: (a) => Math.max(permille(a, 1.5), 10) + 1.55,
  },
  {
    // §4.2.1.2 Online-Banking, Einzelauftrag, zur Gutschrift außerhalb des
    // EWR: 1,5 ‰ vom Auftragswert, mind. 8,00 EUR.
    id: "postbank",
    name: "Postbank",
    kind: "Bank wire",
    country: "Germany",
    tag: "published",
    source: { url: "https://www.postbank.de/downloads/plv.html", asOf: "2026-10-01" },
    fee: (a) => Math.max(permille(a, 1.5), 8),
  },
  {
    // §2 Überweisungen in Drittstaaten: Standardabwicklungsentgelt 2,50 EUR
    // + Beträge unter 250 EUR 10,00 EUR / ab 250 EUR 1,5 ‰, Minimum 12,50 EUR.
    id: "commerzbank",
    name: "Commerzbank",
    kind: "Bank wire",
    country: "Germany",
    tag: "published",
    source: {
      url: "https://www.commerzbank.de/portal/media/efw-dokumente/preis_leistungsverzeichnis.pdf",
      asOf: "2026-11-12",
    },
    fee: (a) => 2.5 + (a < 250 ? 10 : Math.max(permille(a, 1.5), 12.5)),
  },
  {
    // V. Grenzüberschreitende Überweisungen (außer SEPA), Überweisungsausgänge,
    // SHARE-Entgelte: 0,15 % (mind. 7,90 EUR, max. 51,90 EUR).
    id: "comdirect",
    name: "comdirect",
    kind: "Bank wire",
    country: "Germany",
    tag: "published",
    source: { url: "https://www.comdirect.de/formulare/preis-leistungsverzeichnis", asOf: "2026-07-15" },
    fee: (a) => clamp(permille(a, 1.5), 7.9, 51.9),
  },
  {
    // Überweisungsausgänge, SHARE-Überweisungen: bis 500 € 10 €; über 500 €
    // 1,50 ‰, mind. 20 €. (ING's Dec 2026–Jan 2027 fee waiver covers
    // foreign-currency transfers only, not EUR.)
    id: "ing",
    name: "ING",
    kind: "Bank wire",
    country: "Germany",
    tag: "published",
    source: { url: "https://www.ing.de/dokumente/ing-diba-preise-leistungen/", asOf: "2026-11-20" },
    fee: (a) => (a <= 500 ? 10 : Math.max(permille(a, 1.5), 20)),
  },
  {
    // §2.2.2 Drittstaaten, SHARE: bis 100,00 € 6,00 €; ab 100,01 € 1,50 ‰,
    // mind. 12,00 €; jeweils zzgl. 0,25 ‰ Courtage, mind. 2,50 €.
    id: "santander",
    name: "Santander",
    kind: "Bank wire",
    country: "Germany",
    tag: "published",
    source: { url: "https://www.santander.de/content/pdf/preise-leistungen/preisverzeichnis.pdf", asOf: "2026-11-18" },
    fee: (a) => (a <= 100 ? 6 : Math.max(permille(a, 1.5), 12)) + Math.max(permille(a, 0.25), 2.5),
  },
  {
    // Tarievenmededeling AA1678 V08-2026, 8.4 Uitgaande internationale
    // overschrijving: betalingsprovisie 0,121% (min. 9,68, max. 145,20 euro);
    // none via KBC Mobile/Touch up to 1 500 euro in the account's currency.
    // Correspondentkosten (18,15 euro for India) apply only with OUR, not SHA.
    id: "kbc",
    name: "KBC",
    kind: "Bank wire",
    country: "Belgium",
    tag: "published",
    source: {
      url: "https://multimediafiles.kbcgroup.eu/ng/PUBLISHED/KBC/PDF/TARIEVEN/kbc-tarieven-belangrijkste-bankverrichtingen.pdf",
      asOf: "2026-08-01",
    },
    fee: (a) => (a <= 1500 ? 0 : clamp(permille(a, 1.21), 9.68, 145.2)),
  },
  {
    // Brochure tarifaire, Virements à l'étranger: "Emission d'un virement non
    // SEPA en Euros 20 €" (free with the Metal offer, not modelled).
    id: "boursobank",
    name: "BoursoBank",
    kind: "Bank wire",
    country: "France",
    tag: "published",
    source: { url: "https://www.boursobank.com/content/brochure_tarifaire/boursorama_bt.pdf", asOf: "2026-11-18" },
    fee: () => 20,
  },
  {
    // Crédit Agricole prices per regional bank (Caisse régionale); this is
    // CA Aquitaine. "Frais par virement international émis", par Internet:
    // 0,08 %, minimum 16,70 €, maximum 48,10 €. Other regions differ (e.g.
    // CA Centre Ouest: 0,11 %, min. 26,19 €).
    id: "credit-agricole-aquitaine",
    name: "Crédit Agricole Aquitaine",
    kind: "Bank wire",
    country: "France",
    tag: "published",
    source: {
      url: "https://www.credit-agricole.fr/content/dam/assetsca/cr833/npc/documents/pdf/PlaquetteConditionsTarifairesParticuliers_2026.pdf",
      asOf: "2026-01-01",
    },
    fee: (a) => clamp(permille(a, 0.8), 16.7, 48.1),
  },
];

export const EUROPEAN_BANK_SENDERS: SampleSender[] = EUROPEAN_BANKS.map(({ id, name, kind, country, tag, source }) => ({
  id,
  name,
  kind,
  country,
  tag,
  source,
}));

// The pre-selected sender: the first real bank in the list.
export const DEFAULT_SENDER: SampleSender = EUROPEAN_BANK_SENDERS[0];

export const SAMPLE_SENDERS: SampleSender[] = [
  { id: "wise", name: "Wise", kind: "App", tag: "sample" },
  { id: "revolut", name: "Revolut", kind: "App", tag: "sample" },
];

// bps applied on top of the receiving bank's own spread.
const FEE_FNS: Record<string, { fee: SenderFeeFn; bps: number }> = {
  wise: { fee: (a) => a * 0.0045, bps: 0 },
  revolut: { fee: () => 0, bps: 20 },
  ...Object.fromEntries(EUROPEAN_BANKS.map((b) => [b.id, { fee: b.fee, bps: 0 }])),
};

export function getAllSenders(): SampleSender[] {
  return [...EUROPEAN_BANK_SENDERS, ...SAMPLE_SENDERS];
}

export interface SenderAddOn {
  feeFromCurrency: number;
  markupBps: number;
}

export function computeSenderAddOn(senderId: string, amountFromCurrency: number): SenderAddOn {
  const entry = FEE_FNS[senderId];
  if (!entry) {
    throw new Error(`unknown sender id: ${senderId}`);
  }

  return { feeFromCurrency: entry.fee(amountFromCurrency), markupBps: entry.bps };
}
