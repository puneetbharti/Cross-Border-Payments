// One HTTP download that only ever talks to the hosts a source is allowed
// to use: HTTPS only, redirects followed by hand so every hop is checked,
// one time limit for the whole exchange, and a size cap enforced while
// reading (a missing or wrong Content-Length can't get around it).

import { SourceFetchError } from "./errors";

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export const USER_AGENT_PRODUCT = "EurInrRateCollector";
const COLLECTOR_VERSION = "0.1.0";
const MAX_REDIRECTS = 5;

// Honest identification: never a browser user agent.
export function buildUserAgent(contactUrl: string | undefined): string {
  const base = `${USER_AGENT_PRODUCT}/${COLLECTOR_VERSION}`;
  return contactUrl && contactUrl.trim() !== "" ? `${base} (+${contactUrl.trim()})` : base;
}

export interface SecureFetchOptions {
  allowedHosts: readonly string[];
  maxBytes: number;
  timeoutMs: number;
  userAgent: string;
  conditional?: { etag?: string | null; lastModified?: string | null };
  fetchFn?: FetchFn;
}

export interface SecureFetchResult {
  notModified: boolean; // true for HTTP 304; bytes is then empty
  httpStatus: number;
  finalUrl: string;
  bytes: Uint8Array;
  contentType: string | null;
  etag: string | null;
  lastModified: string | null;
  serverDate: string | null;
}

function checkUrl(url: URL, allowed: Set<string>): void {
  if (url.protocol !== "https:") {
    throw new SourceFetchError("insecure_scheme", `refusing ${url.protocol}// for ${url.hostname}`);
  }
  if (!allowed.has(url.hostname.toLowerCase())) {
    throw new SourceFetchError("host_not_allowed", `${url.hostname} is not an allowed host`);
  }
}

function isAbort(err: unknown): boolean {
  return err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
}

async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new SourceFetchError("too_large", `body exceeds ${maxBytes} bytes`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export async function secureFetch(url: string, opts: SecureFetchOptions): Promise<SecureFetchResult> {
  const fetchFn = opts.fetchFn ?? fetch;
  const allowed = new Set(opts.allowedHosts.map((h) => h.toLowerCase()));
  const signal = AbortSignal.timeout(opts.timeoutMs);

  const headers: Record<string, string> = { "User-Agent": opts.userAgent };
  if (opts.conditional?.etag) headers["If-None-Match"] = opts.conditional.etag;
  if (opts.conditional?.lastModified) headers["If-Modified-Since"] = opts.conditional.lastModified;

  let current = new URL(url);
  try {
    for (let redirects = 0; ; redirects++) {
      checkUrl(current, allowed);
      const response = await fetchFn(current.toString(), { headers, redirect: "manual", signal });

      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && response.status !== 304 && location) {
        await response.body?.cancel().catch(() => undefined);
        if (redirects >= MAX_REDIRECTS) {
          throw new SourceFetchError("too_many_redirects", `more than ${MAX_REDIRECTS} redirects`);
        }
        current = new URL(location, current);
        continue;
      }

      const meta = {
        httpStatus: response.status,
        finalUrl: current.toString(),
        contentType: response.headers.get("content-type"),
        etag: response.headers.get("etag"),
        lastModified: response.headers.get("last-modified"),
        serverDate: response.headers.get("date"),
      };
      if (response.status === 304) {
        await response.body?.cancel().catch(() => undefined);
        return { notModified: true, bytes: new Uint8Array(0), ...meta };
      }
      if (response.status < 200 || response.status >= 300) {
        await response.body?.cancel().catch(() => undefined);
        throw new SourceFetchError("http_status", `${current.hostname}${current.pathname}`, response.status);
      }
      return { notModified: false, bytes: await readCapped(response, opts.maxBytes), ...meta };
    }
  } catch (err) {
    if (err instanceof SourceFetchError) throw err;
    if (isAbort(err) || signal.aborted) {
      throw new SourceFetchError("timeout", `no complete response within ${opts.timeoutMs} ms`);
    }
    throw new SourceFetchError("network", err instanceof Error ? err.message : String(err));
  }
}
