// The one way to download a source: its own host only, robots.txt
// honoured, fetched through secureFetch, and the file checked and
// fingerprinted. Every failure is a SourceFetchError.

import type { FetchFn } from "./secureFetch";
import { SourceFetchError } from "./errors";
import { checkRobots } from "./robots";
import type { RobotsCache } from "./robots";
import { secureFetch } from "./secureFetch";
import type { SecureFetchResult } from "./secureFetch";
import { MAX_BYTES, checkFileType, hasPdfSignature, sha256Hex } from "./verify";
import type { FileFormat } from "./verify";

const DEFAULT_TIMEOUT_MS = 8000;

export interface DownloadSpec {
  url: string;
  format: FileFormat;
  allowedHosts: readonly string[];
  fetchTimeoutMs?: number;
}

export interface DownloadDeps {
  userAgent: string;
  robots: RobotsCache;
  nowMs: () => number;
  fetchFn?: FetchFn;
  conditional?: { etag?: string | null; lastModified?: string | null };
}

export interface DownloadedDocument extends SecureFetchResult {
  sha256: string; // "" when notModified
  hasSignature: boolean;
}

export async function downloadSource(spec: DownloadSpec, deps: DownloadDeps): Promise<DownloadedDocument> {
  const host = new URL(spec.url).hostname.toLowerCase();
  if (!spec.allowedHosts.map((h) => h.toLowerCase()).includes(host)) {
    throw new SourceFetchError("host_not_allowed", `${host} is not in this source's allowed hosts`);
  }

  const verdict = await checkRobots(spec.url, {
    allowedHosts: spec.allowedHosts,
    userAgent: deps.userAgent,
    cache: deps.robots,
    nowMs: deps.nowMs,
    fetchFn: deps.fetchFn,
    timeoutMs: spec.fetchTimeoutMs,
  });
  if (verdict === "disallowed") throw new SourceFetchError("robots_disallowed", `robots.txt on ${host} disallows this path`);
  if (verdict === "unreachable") throw new SourceFetchError("robots_unreachable", `robots.txt on ${host} could not be read`);

  const result = await secureFetch(spec.url, {
    allowedHosts: spec.allowedHosts,
    maxBytes: MAX_BYTES[spec.format],
    timeoutMs: spec.fetchTimeoutMs ?? DEFAULT_TIMEOUT_MS,
    userAgent: deps.userAgent,
    conditional: deps.conditional,
    fetchFn: deps.fetchFn,
  });
  if (result.notModified) return { ...result, sha256: "", hasSignature: false };

  checkFileType(result.bytes, spec.format, result.contentType);
  return { ...result, sha256: sha256Hex(result.bytes), hasSignature: hasPdfSignature(result.bytes) };
}
