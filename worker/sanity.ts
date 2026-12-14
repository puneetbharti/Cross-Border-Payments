// Is a parsed bank rate believable? (spec §9) It must sit close to the ECB
// rate, and its markup over the ECB rate must not jump between readings.
// Markups rather than raw rates are compared, so a market move passes.

export const RANGE = { min: 0.95, max: 1.01 } as const;
export const MAX_MARKUP_MOVE = 0.015;
export const AGREE_WITHIN = 0.003;

export type SanityVerdict =
  | { ok: true; markup: number }
  | { ok: false; kind: "range" | "jump"; markup: number; reason: string };

const pts = (x: number) => (x * 100).toFixed(2);

export function checkReading(
  rate: number,
  ecb: number,
  previous: { rate: number; benchmarkRate: number } | null
): SanityVerdict {
  const markup = 1 - rate / ecb;
  if (rate < RANGE.min * ecb || rate > RANGE.max * ecb) {
    return { ok: false, kind: "range", markup, reason: `range: rate ${rate} is outside 95%–101% of the ECB rate ${ecb}` };
  }
  if (previous) {
    const before = 1 - previous.rate / previous.benchmarkRate;
    if (Math.abs(markup - before) > MAX_MARKUP_MOVE + 1e-12) {
      return {
        ok: false,
        kind: "jump",
        markup,
        reason: `jump: markup moved from ${pts(before)}% to ${pts(markup)}% (more than ${pts(MAX_MARKUP_MOVE)} points)`,
      };
    }
  }
  return { ok: true, markup };
}
