// "Sending from" options that are real euro-area banks ("published"), with
// the fees each publishes in its own price list (Preis- und
// Leistungsverzeichnis, tarievenmededeling, brochure tarifaire) for an online
// transfer in EUR to a bank outside the EEA/SEPA zone (India). The EUR
// arrives in India and the Indian bank converts it at its own card rate, so
// no sender-side FX markup is added.
//
// Each bank has a price per charge option:
// - SHA/SHARE (`fee`): the sender pays its bank's fee; intermediary banks may
//   deduct their own charges in transit, which no bank publishes in advance.
// - OUR (`our`): the sender pays everything. Some lists price the other
//   banks' charges up front ("published"); others bill them afterwards.
// - BEN (`ben`): every charge, the sender bank's included, comes out of the
//   transfer.
// An option the list doesn't price is "not_published"; "not_offered" only
// where the list says it isn't available. These are static price-list
// figures: re-check them when `source.asOf` gets old.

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

export interface SenderFeeFn {
  (amountFromCurrency: number): number;
}

export type { ChargeOption } from "../domain/routeRanking";
export type OptionUnavailable = "not_offered" | "not_published";

export interface PriceSource {
  url: string;
  asOf: string;
}

export interface OurPrice {
  // The bank's own fee for an OUR transfer.
  fee: SenderFeeFn;
  // The other banks' charges: priced up front by the bank ("published"), or
  // billed to the sender afterwards at whatever they come to (then the
  // labelled INTERMEDIARY_FEE_ESTIMATE is used).
  surcharge: { kind: "published"; fee: SenderFeeFn } | { kind: "billed_afterwards" };
  source: PriceSource;
}

export interface BenPrice {
  // The bank's own fee, deducted from the transfer.
  fee: SenderFeeFn;
  source: PriceSource;
}

export interface EuropeanBank extends SampleSender {
  // SHA (shared) fee.
  fee: SenderFeeFn;
  our: OurPrice | OptionUnavailable;
  ben: BenPrice | OptionUnavailable;
}

export const EUROPEAN_BANKS: EuropeanBank[] = [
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
    // Volle Entgeltübernahme (OUR), beleglos: 1,5 ‰, mind. 10,00 EUR, zzgl.
    // Porto/SWIFT 1,55 EUR, zzgl. Fremdspesenpauschale (Fixpreis) 25,00 EUR.
    our: {
      fee: (a) => Math.max(permille(a, 1.5), 10) + 1.55,
      surcharge: { kind: "published", fee: () => 25 },
      source: { url: "https://www.deutsche-bank.de/dam/deutschebank/de/shared/pdf/kontakt-und-service/preis-und-leistungsverzeichnis-der-deutsche-bank-ag.pdf", asOf: "2026-10-01" },
    },
    // BEN: "das von der Bank in Abzug gebrachte Entgelt entspricht dem
    // Entgelt einer SHARE-Überweisung".
    ben: {
      fee: (a) => Math.max(permille(a, 1.5), 10) + 1.55,
      source: { url: "https://www.deutsche-bank.de/dam/deutschebank/de/shared/pdf/kontakt-und-service/preis-und-leistungsverzeichnis-der-deutsche-bank-ag.pdf", asOf: "2026-10-01" },
    },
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
    // The 4.2.1.2 fee applies whatever the charge option; under OUR, 12.2.2:
    // "Fallen fremde Kosten … z. B. Spesen eines anderen Kreditinstituts, so
    // werden diese dem Kundenkonto belastet."
    our: {
      fee: (a) => Math.max(permille(a, 1.5), 8),
      surcharge: { kind: "billed_afterwards" },
      source: { url: "https://www.postbank.de/downloads/plv.html", asOf: "2026-10-01" },
    },
    // 12.6, BEN: "das von der Bank in Abzug gebrachte Entgelt entspricht dem
    // Entgelt einer SHARE-Überweisung".
    ben: {
      fee: (a) => Math.max(permille(a, 1.5), 8),
      source: { url: "https://www.postbank.de/downloads/plv.html", asOf: "2026-10-01" },
    },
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
    // §2 (Drittstaaten) gives one price and no OUR or BEN rule (Stand
    // 12.11.2026); OUR/BEN prices appear only for EEA transfers.
    our: "not_published",
    ben: "not_published",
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
    // Same section (gültig ab 14.12.2026): "OUR-Entgelte 0,15 % (mind. 7,90
    // EUR, max. 51,90 EUR) zzgl. Beträge unter 250 EUR 10 EUR, Beträge ab
    // 250 EUR 0,15 % (mind. 12,50 EUR)".
    our: {
      fee: (a) => clamp(permille(a, 1.5), 7.9, 51.9),
      surcharge: { kind: "published", fee: (a) => (a < 250 ? 10 : Math.max(permille(a, 1.5), 12.5)) },
      source: { url: "https://www.comdirect.de/formulare/preis-leistungsverzeichnis", asOf: "2026-12-14" },
    },
    // "BEN-Entgelte (werden dem Empfänger belastet): Beträge unter 250 EUR
    // 12,50 EUR, Beträge ab 250 EUR 0,15 % (mind. 12,50 EUR)".
    ben: {
      fee: (a) => (a < 250 ? 12.5 : Math.max(permille(a, 1.5), 12.5)),
      source: { url: "https://www.comdirect.de/formulare/preis-leistungsverzeichnis", asOf: "2026-12-14" },
    },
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
    // OUR/BEN not confirmed: www.ing.de didn't answer our bot on 28 Dec 2026.
    our: "not_published",
    ben: "not_published",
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
    // Now published under the Openbank name (santander.de redirects to
    // openbank.de), Stand 18.11.2026. OUR: "Entgelte SHARE-Überweisung zzgl.
    // anfallender Fremdbankentgelte. Die von Drittbanken in Rechnung
    // gestellten OUR-Entgelte werden dem Auftraggeber betragsgenau
    // nachbelastet." BEN is allowed for Drittstaaten but its price isn't given.
    our: {
      fee: (a) => (a <= 100 ? 6 : Math.max(permille(a, 1.5), 12)) + Math.max(permille(a, 0.25), 2.5),
      surcharge: { kind: "billed_afterwards" },
      source: { url: "https://www.santander.de/content/pdf/preise-leistungen/preisverzeichnis.pdf", asOf: "2026-11-18" },
    },
    ben: "not_published",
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
    // OUR: the same betalingsprovisie plus "Correspondentkosten … Toeslag
    // voor keuze 'zonder kosten voor de begunstigde'", India 18,15 euro;
    // none via KBC Mobile/Touch up to 1 500 euro. BEN isn't mentioned.
    our: {
      fee: (a) => (a <= 1500 ? 0 : clamp(permille(a, 1.21), 9.68, 145.2)),
      surcharge: { kind: "published", fee: (a) => (a <= 1500 ? 0 : 18.15) },
      source: { url: "https://multimediafiles.kbcgroup.eu/ng/PUBLISHED/KBC/PDF/TARIEVEN/kbc-tarieven-belangrijkste-bankverrichtingen.pdf", asOf: "2026-08-01" },
    },
    ben: "not_published",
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
    // "Option OUR gratuit. Le montant envoyé par le donneur d'ordre sera reçu
    // sans frais supplémentaire à la charge du bénéficiaire. Option appliquée
    // à l'ensemble des virements émis." An option the customer turns on (then
    // for all their transfers), so SHA stays the default. BEN isn't mentioned.
    our: {
      fee: () => 20,
      surcharge: { kind: "published", fee: () => 0 },
      source: { url: "https://www.boursobank.com/content/brochure_tarifaire/boursorama_bt.pdf", asOf: "2026-11-18" },
    },
    ben: "not_published",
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
    // The list gives one price for international transfers and no OUR or
    // BEN rule.
    our: "not_published",
    ben: "not_published",
  },
];

// What intermediary (correspondent) banks are expected to deduct from a EUR
// wire to India with shared charges (SHA). No bank publishes this in advance,
// and it varies by route; KBC is the one bank in our list that prices it:
// "Correspondentkosten" for India, €18.15, charged up front when the sender
// chooses to pay all charges (OUR). We use that as the estimate.
export const INTERMEDIARY_FEE_ESTIMATE = {
  feeFromCurrency: 18.15,
  source: {
    url: "https://multimediafiles.kbcgroup.eu/ng/PUBLISHED/KBC/PDF/TARIEVEN/kbc-tarieven-belangrijkste-bankverrichtingen.pdf",
    asOf: "2026-08-01",
  },
};

export const EUROPEAN_BANK_SENDERS: SampleSender[] = EUROPEAN_BANKS.map(({ id, name, kind, country, tag, source }) => ({
  id,
  name,
  kind,
  country,
  tag,
  source,
}));
