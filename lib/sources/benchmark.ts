// The ECB's euro foreign exchange reference rates, from the ECB's own site
// (not a third-party copy). Daily file for the scheduled run; the 90-day
// file to fill in history on a new install.

import type { DownloadSpec } from "../fetch/download";

export interface BenchmarkSource extends DownloadSpec {
  sourceId: "ecb";
  identity: RegExp;
}

const common = {
  sourceId: "ecb",
  format: "xml",
  allowedHosts: ["www.ecb.europa.eu"],
  identity: /European Central Bank/,
  fetchTimeoutMs: 15000,
} as const;

export const ECB_DAILY: BenchmarkSource = {
  ...common,
  url: "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml",
};

export const ECB_HIST_90D: BenchmarkSource = {
  ...common,
  url: "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml",
};

const DAY_BLOCK = /<Cube\s+time=['"](\d{4}-\d{2}-\d{2})['"]\s*>([\s\S]*?)<\/Cube>/g;
const INR = /<Cube\s+currency=['"]INR['"]\s+rate=['"]([\d.]+)['"]/;

export function parseEcbInr(xml: string): { date: string; rate: number }[] {
  const out: { date: string; rate: number }[] = [];
  for (const [, date, body] of xml.matchAll(DAY_BLOCK)) {
    const m = body.match(INR);
    const rate = m ? Number(m[1]) : NaN;
    if (Number.isFinite(rate) && rate > 0) out.push({ date, rate });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
