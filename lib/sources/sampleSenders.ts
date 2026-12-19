// "Sending from" options: the bank or app a customer in Europe sends from.
//
// - EUROPEAN_BANK_SENDERS ("published"): real euro-area banks with their
//   published fees; see lib/sources/europeanBanks.ts.
// - SAMPLE_SENDERS ("sample"): illustrative placeholders ported from the
//   design mockup (Design/Landing v2-html/). Not sourced from the provider —
//   must stay visibly marked as such wherever rendered.

import {
  EUROPEAN_BANKS,
  EUROPEAN_BANK_SENDERS,
  INTERMEDIARY_FEE_ESTIMATE,
  type SampleSender,
  type SenderFeeFn,
} from "./europeanBanks";

export type { SampleSender } from "./europeanBanks";
export { INTERMEDIARY_FEE_ESTIMATE } from "./europeanBanks";

// The pre-selected sender: the first real bank in the list.
export const DEFAULT_SENDER: SampleSender = EUROPEAN_BANK_SENDERS[0];

export const SAMPLE_SENDERS: SampleSender[] = [
  { id: "wise", name: "Wise", kind: "App", tag: "sample" },
  { id: "revolut", name: "Revolut", kind: "App", tag: "sample" },
];

// Two kinds of sender:
// - a bank wire in EUR ("published" banks): the Indian bank converts the
//   euros at its own rate, after intermediary banks take their cut;
// - an app (Wise, Revolut) that converts to INR itself and pays out rupees:
//   the receiving bank's rate and fees don't apply. Its rate is the reference
//   rate less `bps`.
interface SenderModel {
  fee: SenderFeeFn;
  bps: number;
  convertsToInr: boolean;
}

const FEE_FNS: Record<string, SenderModel> = {
  // 0.619%: Wise's own comparison for €1,000 EUR→INR on 19 Dec 2026 showed a
  // €6.19 fee at its own rate. One data point; Wise's real fee has a fixed
  // and a percentage part.
  wise: { fee: (a) => a * 0.00619, bps: 0, convertsToInr: true },
  revolut: { fee: () => 0, bps: 20, convertsToInr: true },
  ...Object.fromEntries(EUROPEAN_BANKS.map((b) => [b.id, { fee: b.fee, bps: 0, convertsToInr: false }])),
};

export function getAllSenders(): SampleSender[] {
  return [...EUROPEAN_BANK_SENDERS, ...SAMPLE_SENDERS];
}

export interface SenderAddOn {
  feeFromCurrency: number;
  markupBps: number;
  // The sender converts to INR and pays out rupees itself.
  convertsToInr: boolean;
  // Estimated deduction by intermediary banks on the way (bank wires only).
  intermediaryFeeFromCurrency: number;
}

export function computeSenderAddOn(senderId: string, amountFromCurrency: number): SenderAddOn {
  const entry = FEE_FNS[senderId];
  if (!entry) {
    throw new Error(`unknown sender id: ${senderId}`);
  }

  return {
    feeFromCurrency: entry.fee(amountFromCurrency),
    markupBps: entry.bps,
    convertsToInr: entry.convertsToInr,
    intermediaryFeeFromCurrency: entry.convertsToInr ? 0 : INTERMEDIARY_FEE_ESTIMATE.feeFromCurrency,
  };
}
