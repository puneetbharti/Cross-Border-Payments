// The transfer amount that fits inside a total the sender is willing to pay,
// when some charges are paid on top of the transfer (SHA, OUR). Fees are
// charged on the transfer amount, not the total, so it's solved for.
//
// Returns the largest whole-cent P (>= 0) with P + chargedOnTop(P) <= total,
// or 0 if even the minimum charge exceeds the total. Assumes
// P + chargedOnTop(P) never decreases as P grows: bank fees only step up.
// A fee step can leave part of the total unspent (e.g. ING above €500).
export function solveTransferAmount(totalFromCurrency: number, chargedOnTop: (transfer: number) => number): number {
  const totalCents = Math.round(totalFromCurrency * 100);
  const fits = (cents: number) => {
    const p = cents / 100;
    return Math.round((p + chargedOnTop(p)) * 100) <= totalCents;
  };
  if (totalCents <= 0 || !fits(0)) return 0;

  // Invariant: fits(lo), and the largest fitting cent is in [lo, hi].
  let lo = 0;
  let hi = totalCents;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(mid)) lo = mid;
    else hi = mid - 1;
  }
  return lo / 100;
}
