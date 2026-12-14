// "Sending from" options: the bank or app a customer in Europe sends from.
//
// - EUROPEAN_BANK_SENDERS ("published"): real euro-area banks with their
//   published fees; see lib/sources/europeanBanks.ts.
// - SAMPLE_SENDERS ("sample"): illustrative placeholders ported from the
//   design mockup (Design/Landing v2-html/). Not sourced from the provider —
//   must stay visibly marked as such wherever rendered.

import { EUROPEAN_BANKS, EUROPEAN_BANK_SENDERS, type SampleSender, type SenderFeeFn } from "./europeanBanks";

export type { SampleSender } from "./europeanBanks";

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
