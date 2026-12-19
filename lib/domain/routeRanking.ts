// Combines a receiving bank's own (real, bank-sourced) cost with the sender
// side (lib/sources/sampleSenders.ts) so the UI can rank "sender + receiver"
// routes. For a EUR bank wire with a zero add-on this reduces exactly to the
// receiver's own numbers from lib/domain/costEngine.ts. For a sender that
// converts to INR itself, the receiver's rate and fee drop out.

export interface ReceiverCost {
  effectiveRate: number;
  feeFromCurrency: number;
}

export interface SenderAddOnInput {
  feeFromCurrency: number;
  markupBps: number;
  // The sender converts to INR itself and pays out rupees (Wise, Revolut):
  // the receiving bank's rate and inward fee don't apply.
  convertsToInr: boolean;
  // Estimated deduction by intermediary banks on a EUR wire.
  intermediaryFeeFromCurrency: number;
}

export interface CombinedRoute {
  // Every fee in the sending currency: sender, intermediaries, receiver.
  feeFromCurrency: number;
  senderFeeFromCurrency: number;
  intermediaryFeeFromCurrency: number;
  receiverFeeFromCurrency: number;
  // Whether the sender, not the receiving bank, converts to INR.
  senderConverts: boolean;
  // What gets converted: amount minus every fee.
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
  const netSend = amountFromCurrency - feeFromCurrency;
  const amountReceived = netSend * effectiveRate;

  return {
    feeFromCurrency,
    senderFeeFromCurrency: senderAddOn.feeFromCurrency,
    intermediaryFeeFromCurrency,
    receiverFeeFromCurrency,
    senderConverts,
    netSendFromCurrency: netSend,
    effectiveRate,
    rateMarkupToCurrency: netSend * (benchmarkRate - effectiveRate),
    amountReceived,
  };
}

// Orders the "every pairing" grid: senders (rows) by the most that can arrive
// through them, receivers (columns) by what arrives from the best sender.
// Best first; ties keep the order given (Array.prototype.sort is stable).
export function sortPairingGrid(
  senderIds: string[],
  receiverIds: string[],
  amountReceived: (senderId: string, receiverId: string) => number
): { senders: string[]; receivers: string[] } {
  const bestFor = (s: string) => Math.max(-Infinity, ...receiverIds.map((r) => amountReceived(s, r)));
  const senders = [...senderIds].sort((a, b) => bestFor(b) - bestFor(a));
  const top = senders[0];
  const receivers =
    top === undefined ? [...receiverIds] : [...receiverIds].sort((a, b) => amountReceived(top, b) - amountReceived(top, a));
  return { senders, receivers };
}
