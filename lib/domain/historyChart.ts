// Pure helpers for the rate-history chart (app/RateHistoryChart.tsx).

export interface Point {
  date: string; // YYYY-MM-DD
  rate: number;
}

const DAY_MS = 86_400_000;

export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += DAY_MS) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

// Round tick values covering [min, max], about `count` of them.
export function niceTicks(min: number, max: number, count: number): number[] {
  if (min === max) {
    min -= 0.5;
    max += 0.5;
  }
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const ticks: number[] = [];
  for (let v = Math.floor(min / step) * step; v <= Math.ceil(max / step) * step + step / 1e6; v += step) {
    ticks.push(Math.round(v * 1e6) / 1e6);
  }
  return ticks;
}

export function valueAt(series: Point[], date: string): number | undefined {
  return series.find((p) => p.date === date)?.rate;
}
