// Combines a receiving bank's own (real, bank-sourced) cost with an optional
// sender-side add-on (lib/sources/sampleSenders.ts) so the UI can rank "sender +
// receiver" routes the way the ported landing design expects. When the
// add-on is zero, this reduces exactly to the
// receiver's own numbers from lib/domain/costEngine.ts — nothing invented is added.

export interface ReceiverCost {
  effectiveRate: number;
  feeFromCurrency: number;
}

export interface SenderAddOnInput {
  feeFromCurrency: number;
  markupBps: number;
}

export interface CombinedRoute {
  // Total of both banks' fees, in the sending currency.
  feeFromCurrency: number;
  senderFeeFromCurrency: number;
  receiverFeeFromCurrency: number;
  // What reaches the receiving bank to be converted: amount minus both fees.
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
  const receiverFractionOff = 1 - receiver.effectiveRate / benchmarkRate;
  const combinedFractionOff = receiverFractionOff + senderAddOn.markupBps / 10000;
  const effectiveRate = benchmarkRate * (1 - combinedFractionOff);

  const feeFromCurrency = receiver.feeFromCurrency + senderAddOn.feeFromCurrency;
  const netSend = amountFromCurrency - feeFromCurrency;
  const amountReceived = netSend * effectiveRate;

  return {
    feeFromCurrency,
    senderFeeFromCurrency: senderAddOn.feeFromCurrency,
    receiverFeeFromCurrency: receiver.feeFromCurrency,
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
