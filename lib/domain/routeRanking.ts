// Combines a receiving bank's own (real, bank-sourced) cost with the sender
// side (lib/sources/sampleSenders.ts) so the UI can rank "sender + receiver"
// routes. For a EUR bank wire with a zero add-on this reduces exactly to the
// receiver's own numbers from lib/domain/costEngine.ts. For a sender that
// converts to INR itself, the receiver's rate and fee drop out.

export interface ReceiverCost {
  effectiveRate: number;
  feeFromCurrency: number;
}

export type ChargeOption = "SHA" | "OUR" | "BEN";

export interface SenderAddOnInput {
  // The sender bank's (or app's) own fee.
  feeFromCurrency: number;
  markupBps: number;
  // The sender converts to INR itself and pays out rupees (Wise, Revolut):
  // the receiving bank's rate and inward fee don't apply.
  convertsToInr: boolean;
  // Intermediary banks' charges on a EUR wire: the estimate deducted in
  // transit (SHA, BEN), or the surcharge paid up front (OUR).
  intermediaryFeeFromCurrency: number;
  // null for Wise and Revolut, which don't send a bank wire.
  chargeOption: ChargeOption | null;
  // What's sent: the total less any charges paid on top of it.
  transferAmountFromCurrency: number;
  // The sender's fee comes off the transfer (BEN, apps), not on top of it.
  senderFeeDeducted: boolean;
  // The intermediary charges are paid up front (OUR).
  intermediaryPaidUpFront: boolean;
  // The intermediary figure is our estimate, not a published price.
  intermediaryIsEstimate: boolean;
}

export interface CombinedRoute {
  // Every fee in the sending currency: sender, intermediaries, receiver.
  feeFromCurrency: number;
  senderFeeFromCurrency: number;
  intermediaryFeeFromCurrency: number;
  receiverFeeFromCurrency: number;
  // Whether the sender, not the receiving bank, converts to INR.
  senderConverts: boolean;
  chargeOption: ChargeOption | null;
  transferAmountFromCurrency: number;
  // What leaves the sender's account: the transfer plus charges paid on top.
  // A fee step can leave it below the total typed in.
  totalPaidFromCurrency: number;
  // Part of the total that stays in the account because a fee steps up above
  // the transfer amount; 0 when only cent rounding separates them.
  unspentFromCurrency: number;
  intermediaryPaidUpFront: boolean;
  intermediaryIsEstimate: boolean;
  // The charges use up the whole amount: nothing arrives.
  tooSmall: boolean;
  // What gets converted: the transfer minus every fee deducted on the way.
  netSendFromCurrency: number;
  effectiveRate: number;
  // Lost to the rate being below the benchmark, on the converted amount.
  rateMarkupToCurrency: number;
  amountReceived: number;
}

export function computeCombinedRoute(
  amountFromCurrency: number,
  benchmarkRate: number,
  receiver: ReceiverCost,
  senderAddOn: SenderAddOnInput
): CombinedRoute {
  const senderConverts = senderAddOn.convertsToInr;
  // When the sender converts, the receiving bank only receives rupees.
  const receiverFractionOff = senderConverts ? 0 : 1 - receiver.effectiveRate / benchmarkRate;
  const combinedFractionOff = receiverFractionOff + senderAddOn.markupBps / 10000;
  const effectiveRate = benchmarkRate * (1 - combinedFractionOff);

  const receiverFeeFromCurrency = senderConverts ? 0 : receiver.feeFromCurrency;
  const intermediaryFeeFromCurrency = senderConverts ? 0 : senderAddOn.intermediaryFeeFromCurrency;
  const feeFromCurrency = senderAddOn.feeFromCurrency + intermediaryFeeFromCurrency + receiverFeeFromCurrency;
  const transfer = senderAddOn.transferAmountFromCurrency;
  const net =
    transfer -
    (senderAddOn.senderFeeDeducted ? senderAddOn.feeFromCurrency : 0) -
    (senderAddOn.intermediaryPaidUpFront ? 0 : intermediaryFeeFromCurrency) -
    receiverFeeFromCurrency;
  const tooSmall = net <= 0;
  const netSend = tooSmall ? 0 : net;
  const totalPaid =
    transfer +
    (senderAddOn.senderFeeDeducted ? 0 : senderAddOn.feeFromCurrency) +
    (senderAddOn.intermediaryPaidUpFront ? intermediaryFeeFromCurrency : 0);

  return {
    feeFromCurrency,
    senderFeeFromCurrency: senderAddOn.feeFromCurrency,
    intermediaryFeeFromCurrency,
    receiverFeeFromCurrency,
    senderConverts,
    chargeOption: senderAddOn.chargeOption,
    transferAmountFromCurrency: transfer,
    totalPaidFromCurrency: totalPaid,
    // The solver leaves at most a cent over unless a fee really steps up.
    unspentFromCurrency: amountFromCurrency - totalPaid > 0.015 ? amountFromCurrency - totalPaid : 0,
    intermediaryPaidUpFront: senderAddOn.intermediaryPaidUpFront,
    intermediaryIsEstimate: senderAddOn.intermediaryIsEstimate,
    tooSmall,
    netSendFromCurrency: netSend,
    effectiveRate,
    rateMarkupToCurrency: netSend * (benchmarkRate - effectiveRate),
    amountReceived: netSend * effectiveRate,
  };
}

// Orders the "every pairing" grid: senders (rows) by the most that can arrive
// through them, receivers (columns) by what arrives from the best sender.
// Best first; ties keep the order given (Array.prototype.sort is stable).
// A null cell (the option isn't available) sorts after every figure.
export function sortPairingGrid(
  senderIds: string[],
  receiverIds: string[],
  amountReceived: (senderId: string, receiverId: string) => number | null
): { senders: string[]; receivers: string[] } {
  const value = (s: string, r: string) => amountReceived(s, r) ?? -Infinity;
  const bestFor = (s: string) => Math.max(-Infinity, ...receiverIds.map((r) => value(s, r)));
  const byDesc = (x: number, y: number) => (x === y ? 0 : y > x ? 1 : -1);
  const senders = [...senderIds].sort((a, b) => byDesc(bestFor(a), bestFor(b)));
  const top = senders[0];
  const receivers =
    top === undefined ? [...receiverIds] : [...receiverIds].sort((a, b) => byDesc(value(top, a), value(top, b)));
  return { senders, receivers };
}
