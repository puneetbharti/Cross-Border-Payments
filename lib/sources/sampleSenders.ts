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
  type ChargeOption,
  type EuropeanBank,
  type OptionUnavailable,
  type SampleSender,
  type SenderFeeFn,
} from "./europeanBanks";
import { solveTransferAmount } from "../domain/transferAmount";
import type { SenderAddOnInput } from "../domain/routeRanking";

export type { ChargeOption, OptionUnavailable, SampleSender } from "./europeanBanks";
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
interface AppModel {
  fee: SenderFeeFn;
  bps: number;
}

const APPS: Record<string, AppModel> = {
  // 0.619%: Wise's own comparison for €1,000 EUR→INR on 19 Dec 2026 showed a
  // €6.19 fee at its own rate. One data point; Wise's real fee has a fixed
  // and a percentage part.
  wise: { fee: (a) => a * 0.00619, bps: 0 },
  revolut: { fee: () => 0, bps: 20 },
};

const BANKS: Record<string, EuropeanBank> = Object.fromEntries(EUROPEAN_BANKS.map((b) => [b.id, b]));

export function getAllSenders(): SampleSender[] {
  return [...EUROPEAN_BANK_SENDERS, ...SAMPLE_SENDERS];
}

// Everything computeCombinedRoute needs about the sender side; see
// SenderAddOnInput in lib/domain/routeRanking.ts.
export type SenderAddOn = SenderAddOnInput;

const CHARGE_OPTIONS: readonly ChargeOption[] = ["SHA", "OUR", "BEN"];

const optionPrice = (bank: EuropeanBank, option: ChargeOption) =>
  option === "SHA" ? { fee: bank.fee } : option === "OUR" ? bank.our : bank.ben;

// Which charge options a bank wire sender has a published price for; null
// for Wise and Revolut, which don't send a bank wire.
export function chargeOptionAvailability(senderId: string): Record<ChargeOption, "available" | OptionUnavailable> | null {
  const bank = BANKS[senderId];
  if (!bank) {
    if (APPS[senderId]) return null;
    throw new Error(`unknown sender id: ${senderId}`);
  }
  const entries = CHARGE_OPTIONS.map((o) => {
    const price = optionPrice(bank, o);
    return [o, typeof price === "string" ? price : "available"] as const;
  });
  return Object.fromEntries(entries) as Record<ChargeOption, "available" | OptionUnavailable>;
}

// The sender side of a route for a total of `totalFromCurrency` leaving the
// sender's account. Bank wires depend on the charge option (default SHA);
// Wise and Revolut ignore it.
export function computeSenderAddOn(senderId: string, totalFromCurrency: number): SenderAddOn;
export function computeSenderAddOn(
  senderId: string,
  totalFromCurrency: number,
  option: ChargeOption
): SenderAddOn | { unavailable: OptionUnavailable };
export function computeSenderAddOn(
  senderId: string,
  totalFromCurrency: number,
  option: ChargeOption = "SHA"
): SenderAddOn | { unavailable: OptionUnavailable } {
  const app = APPS[senderId];
  if (app) {
    return {
      feeFromCurrency: app.fee(totalFromCurrency),
      markupBps: app.bps,
      convertsToInr: true,
      intermediaryFeeFromCurrency: 0,
      chargeOption: null,
      transferAmountFromCurrency: totalFromCurrency,
      senderFeeDeducted: true,
      intermediaryPaidUpFront: false,
      intermediaryIsEstimate: false,
    };
  }
  const bank = BANKS[senderId];
  if (!bank) {
    throw new Error(`unknown sender id: ${senderId}`);
  }
  const wire = { markupBps: 0, convertsToInr: false, chargeOption: option };
  const estimate = INTERMEDIARY_FEE_ESTIMATE.feeFromCurrency;

  if (option === "SHA") {
    const transfer = solveTransferAmount(totalFromCurrency, bank.fee);
    return {
      ...wire,
      feeFromCurrency: bank.fee(transfer),
      intermediaryFeeFromCurrency: estimate,
      transferAmountFromCurrency: transfer,
      senderFeeDeducted: false,
      intermediaryPaidUpFront: false,
      intermediaryIsEstimate: true,
    };
  }
  if (option === "OUR") {
    const our = bank.our;
    if (typeof our === "string") return { unavailable: our };
    const surcharge = our.surcharge.kind === "published" ? our.surcharge.fee : () => estimate;
    const transfer = solveTransferAmount(totalFromCurrency, (p) => our.fee(p) + surcharge(p));
    return {
      ...wire,
      feeFromCurrency: our.fee(transfer),
      intermediaryFeeFromCurrency: surcharge(transfer),
      transferAmountFromCurrency: transfer,
      senderFeeDeducted: false,
      intermediaryPaidUpFront: true,
      intermediaryIsEstimate: our.surcharge.kind !== "published",
    };
  }
  const ben = bank.ben;
  if (typeof ben === "string") return { unavailable: ben };
  return {
    ...wire,
    feeFromCurrency: ben.fee(totalFromCurrency),
    intermediaryFeeFromCurrency: estimate,
    transferAmountFromCurrency: totalFromCurrency,
    senderFeeDeducted: true,
    intermediaryPaidUpFront: false,
    intermediaryIsEstimate: true,
  };
}
