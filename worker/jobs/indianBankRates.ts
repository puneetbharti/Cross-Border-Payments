// One Indian bank's rate sheet: download → keep → read → check → store or
// hold back.

import { acceptHeld, holdReading, supersedeHeld, unresolvedHeld } from "../../lib/db/heldReadings";
import { getDocument, readDocumentBytes } from "../../lib/db/documents";
import { documentHasReading, hasBankRate, insertBankRate, latestBankRate, latestBenchmark, publishedKey } from "../../lib/db/rates";
import { readRateDocument, type RateSource } from "../../lib/sources/indianBanks";
import { downloadAndStore, jobResultForError, type Job } from "../jobContext";
import { AGREE_WITHIN, checkReading } from "../sanity";

export function indianBankJob(source: RateSource): Job {
  const bankId = source.bankId;
  return async (ctx, runId) => {
    let doc;
    try {
      doc = await downloadAndStore(ctx, bankId, source);
    } catch (err) {
      return jobResultForError(err);
    }
    const base = { httpStatus: doc.httpStatus, finalUrl: doc.finalUrl, documentSha: doc.documentSha };
    let bytes: Uint8Array;
    if (doc.notModified) {
      // A copy kept earlier but never turned into a reading (no ECB rate
      // yet, or a parse failure since fixed) is read again from disk.
      const kept = doc.documentSha ? getDocument(ctx.db, doc.documentSha) : undefined;
      if (!kept?.path || documentHasReading(ctx.db, kept.sha256)) return { outcome: "unchanged", ...base };
      bytes = readDocumentBytes(ctx.dataDir, kept);
    } else {
      bytes = doc.bytes;
    }

    let reading;
    try {
      reading = await readRateDocument(source, bytes, ctx.extractText);
    } catch (err) {
      return { ...jobResultForError(err), ...base };
    }

    const nowIso = new Date(ctx.nowMs()).toISOString();
    const key = publishedKey(reading.publishedAt, nowIso);
    if (hasBankRate(ctx.db, bankId, key)) return { outcome: "unchanged", ...base };

    const ecb = latestBenchmark(ctx.db);
    if (!ecb) return { outcome: "sanity_failed", ...base, error: "no ECB rate yet" };

    const prev = latestBankRate(ctx.db, bankId);
    const previous = prev && prev.benchmarkRate !== null ? { rate: prev.rate, benchmarkRate: prev.benchmarkRate } : null;
    const verdict = checkReading(reading.rate, ecb.rate, previous);
    const stored = { ...reading, benchmarkRate: ecb.rate, documentSha: doc.documentSha, runId };

    if (verdict.ok) {
      insertBankRate(ctx.db, { bankId, fetchedAt: nowIso, ...stored });
      supersedeHeld(ctx.db, unresolvedHeld(ctx.db, bankId).map((h) => h.id));
      ctx.log({ event: "rate_accepted", sourceId: bankId, rate: reading.rate, publishedAt: reading.publishedAt });
      return { outcome: "ok", ...base };
    }

    const held = unresolvedHeld(ctx.db, bankId);
    if (held.some((h) => h.publishedKey === key)) {
      return { outcome: "sanity_failed", ...base, error: "already held" };
    }
    const id = holdReading(ctx.db, { bankId, ...stored, markup: verdict.markup, reason: verdict.reason, heldAt: nowIso });
    ctx.log({ event: "rate_held", sourceId: bankId, rate: reading.rate, reason: verdict.reason });

    // Two different rate sheets agreeing on a new markup level is a real
    // change in the bank's pricing. Only for jumps: out-of-range readings
    // that agree may just be the same parsing mistake twice. Only dated
    // sheets from different files: an undated page seen at two slots is
    // one sheet, not two.
    if (verdict.kind === "jump" && reading.publishedAt !== null) {
      const partner = held
        .filter(
          (h) =>
            h.reason.startsWith("jump:") &&
            h.publishedAt !== null &&
            h.documentSha !== doc.documentSha &&
            Math.abs(h.markup - verdict.markup) <= AGREE_WITHIN + 1e-12
        )
        .pop();
      if (partner) {
        acceptHeld(ctx.db, [partner.id, id], "accepted_auto");
        ctx.log({ event: "rate_accepted_auto", sourceId: bankId, rate: reading.rate });
        return { outcome: "ok", ...base };
      }
    }
    return { outcome: "sanity_failed", ...base, error: verdict.reason };
  };
}
