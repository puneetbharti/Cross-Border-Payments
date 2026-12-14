// Stores the ECB's EUR→INR reference rate for every date in the file that
// is new or changed.

import { benchmarkOnOrBefore, upsertBenchmark } from "../../lib/db/rates";
import { checkIdentity } from "../../lib/fetch/verify";
import { parseEcbInr, type BenchmarkSource } from "../../lib/sources/benchmark";
import { downloadAndStore, jobResultForError, type Job } from "../jobContext";

export function ecbJob(spec: BenchmarkSource): Job {
  return async (ctx, runId) => {
    let doc;
    try {
      doc = await downloadAndStore(ctx, spec.sourceId, spec);
    } catch (err) {
      return jobResultForError(err);
    }
    const base = { httpStatus: doc.httpStatus, finalUrl: doc.finalUrl, documentSha: doc.documentSha };
    if (doc.notModified) return { outcome: "unchanged", ...base };

    try {
      const xml = new TextDecoder().decode(doc.bytes);
      checkIdentity(xml, spec.identity);
      const rates = parseEcbInr(xml);
      if (rates.length === 0) throw new Error("no INR rate found in the ECB file");
      const fetchedAt = new Date(ctx.nowMs()).toISOString();
      let changed = 0;
      for (const r of rates) {
        const stored = benchmarkOnOrBefore(ctx.db, r.date);
        if (stored?.date === r.date && stored.rate === r.rate) continue;
        upsertBenchmark(ctx.db, { date: r.date, rate: r.rate, fetchedAt, runId });
        changed++;
      }
      ctx.log({ event: "ecb_rates", sourceId: spec.sourceId, dates: rates.length, changed });
      return { outcome: changed > 0 ? "ok" : "unchanged", ...base };
    } catch (err) {
      return { ...jobResultForError(err), ...base };
    }
  };
}
