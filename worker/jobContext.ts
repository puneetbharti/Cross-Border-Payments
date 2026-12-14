// What every job gets, and the shared download-then-keep step.

import type { Db } from "../lib/db/connection";
import { latestDocumentForUrl, storeDocument } from "../lib/db/documents";
import type { RunOutcome } from "../lib/db/runs";
import { downloadSource, type DownloadSpec } from "../lib/fetch/download";
import { SourceFetchError, outcomeFor } from "../lib/fetch/errors";
import type { RobotsCache } from "../lib/fetch/robots";
import type { FetchFn } from "../lib/fetch/secureFetch";
import type { PdfTextExtractor } from "../lib/sources/indianBanks";

export interface JobContext {
  db: Db;
  dataDir: string;
  userAgent: string;
  robots: RobotsCache;
  nowMs: () => number;
  fetchFn?: FetchFn;
  extractText: PdfTextExtractor;
  log: (event: Record<string, unknown>) => void;
}

export interface JobResult {
  outcome: RunOutcome;
  httpStatus?: number | null;
  finalUrl?: string | null;
  documentSha?: string | null;
  error?: string | null;
}

export type Job = (ctx: JobContext, runId: number) => Promise<JobResult>;

export type Downloaded =
  | { notModified: true; documentSha: string | null; httpStatus: number; finalUrl: string }
  | { notModified: false; bytes: Uint8Array; documentSha: string; httpStatus: number; finalUrl: string };

// Downloads through every check (allow-list, robots.txt, HTTPS, size, type),
// asking only for a newer copy than the last one kept, and keeps the file.
export async function downloadAndStore(ctx: JobContext, sourceId: string, spec: DownloadSpec): Promise<Downloaded> {
  const last = latestDocumentForUrl(ctx.db, sourceId, spec.url);
  const doc = await downloadSource(spec, {
    userAgent: ctx.userAgent,
    robots: ctx.robots,
    nowMs: ctx.nowMs,
    fetchFn: ctx.fetchFn,
    conditional: last ? { etag: last.etag, lastModified: last.lastModified } : undefined,
  });
  if (doc.notModified) {
    return { notModified: true, documentSha: last?.sha256 ?? null, httpStatus: doc.httpStatus, finalUrl: doc.finalUrl };
  }
  storeDocument(ctx.db, ctx.dataDir, {
    sha256: doc.sha256,
    sourceId,
    format: spec.format,
    url: spec.url,
    finalUrl: doc.finalUrl,
    contentType: doc.contentType,
    fetchedAt: new Date(ctx.nowMs()).toISOString(),
    etag: doc.etag,
    lastModified: doc.lastModified,
    serverDate: doc.serverDate,
    hasSignature: doc.hasSignature,
    acquired: "download",
  }, doc.bytes);
  return { notModified: false, bytes: doc.bytes, documentSha: doc.sha256, httpStatus: doc.httpStatus, finalUrl: doc.finalUrl };
}

export function jobResultForError(err: unknown): JobResult {
  if (err instanceof SourceFetchError) {
    return { outcome: outcomeFor(err), httpStatus: err.httpStatus ?? null, error: err.message };
  }
  return { outcome: "parse_failed", error: err instanceof Error ? err.message : String(err) };
}
