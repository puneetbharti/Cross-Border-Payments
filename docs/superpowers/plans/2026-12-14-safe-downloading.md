# Safe Downloading Implementation Plan (plans 0 + 1)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade Next.js to 16.4.5, then build the authenticity layer (`lib/fetch/`) and route every Indian bank download through it, so the app only ever accepts files that came over HTTPS from the bank's own domain, respect robots.txt, and pass file-type and identity checks.

**Architecture:** Four small modules under `lib/fetch/`: `secureFetch` (one HTTP fetch with allow-listed hosts, manual redirects, timeout and size cap), `robots` (RFC 9309 parsing, matching and per-host caching), `verify` (file type, SHA-256, identity marker, signature presence) and `download` (composes the three). The existing `fetchBankQuote` keeps its shape but now receives the source rather than a URL, and checks the bank's identity marker on the extracted text. Storage, scheduling and the worker come in later plans (2–6); this plan changes nothing about when downloads happen.

**Tech Stack:** Node 22 global `fetch` (undici) with `redirect: "manual"`, `node:crypto` for SHA-256, existing `pdf-parse` v2, Jest via `next/jest`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-14-download-worker-design.md` — §4 (constraints: Next.js upgrade, robots.txt findings), §8 steps 1–6 and 9 (authenticity), §14 (testing). Steps 7–8 of §8 (storing files, conditional requests) are built here only as far as `secureFetch` accepting conditional headers and returning response headers; storing happens in plan 2/3.

## Global Constraints

- Next.js and `eslint-config-next` pinned to exactly `16.4.5`.
- HTTPS only, including every redirect hop. Never disable certificate checks.
- Hosts are matched **exactly** (lower-cased), never by suffix.
- At most **5** redirects per fetch.
- Size caps: **10 MB** (10 × 1024 × 1024 bytes) for PDF, **5 MB** for HTML, **500 KiB** for robots.txt (RFC 9309 minimum). Enforced while reading the body, not only from `Content-Length`.
- Default timeout **8000 ms** for the whole fetch (all hops and the body); per-source `fetchTimeoutMs` overrides (IOB 15000, BoB 30000, PNB 30000 — unchanged from today).
- User-Agent: `EurInrRateCollector/0.1.0 (+<WORKER_CONTACT_URL>)`, or `EurInrRateCollector/0.1.0` when `WORKER_CONTACT_URL` is unset or empty. Never a browser user agent. Robots product token: `EurInrRateCollector`.
- robots.txt per RFC 9309: any 4xx → everything allowed; 5xx or no response → nothing allowed for now; redirects followed under the same rules; result cached per host for 24 hours.
- Test fixtures are short text extracts, never whole bank documents (public repo).
- Do not work around blocks: SBI (HTTP 404) and Bank of Baroda (redirects to `/fortiadc_captcha/index.html` since 14 Dec 2026) must fail cleanly, not be bypassed.

## Review Focus

1. **Look-alike hosts** — a redirect to `pnb.bank.in.evil.example` or `evilpnb.bank.in` must be rejected; only exact allow-listed hosts pass. (Task 2)
2. **Relative and protocol-relative redirects** — `Location: /x` resolves against the current URL and is allowed; `Location: //other.example/x` is a different host and is rejected. (Task 2)
3. **Missing or lying `Content-Length`** — a body larger than the cap is rejected even when the header is absent or claims less. (Task 2)
4. **Messy robots.txt** — a UTF-8 BOM, CRLF line endings, upper-case directives and an `Allow` longer than the matching `Disallow` must parse correctly (path allowed). (Task 3)
5. **HTML with leading whitespace, and captcha pages** — IOB and Canara pages start with blank lines before `<!DOCTYPE`; they must pass the type check. A captcha page served with 200 must fail the identity check. (Tasks 4 and 6)

---

### Task 1: Upgrade Next.js to 16.4.5

**Files:**
- Modify: `package.json` (`next`, `eslint-config-next`), `package-lock.json`

**Interfaces:** none.

- [ ] **Step 1: Bump both packages**

Run: `npm install --save-exact next@16.4.5 && npm install --save-dev --save-exact eslint-config-next@16.4.5`
Expected: `package.json` shows `"next": "16.4.5"` and `"eslint-config-next": "16.4.5"`.

- [ ] **Step 2: Read the upgrade notes**

Check `node_modules/next/dist/docs/` for anything new since 16.4.3 that affects route handlers, `instrumentation.ts` or `cacheComponents` (AGENTS.md requires this). Note findings in the commit message if any.

- [ ] **Step 3: Verify nothing broke**

Run: `npx jest && npx tsc --noEmit --incremental false && npx eslint app lib tests`
Expected: all tests pass (108 at the start of this plan); tsc exit 0; eslint reports only the existing `lib/types.ts:18` `no-explicit-any` error.

Run: `npm run build`
Expected: build completes. (If the build prints a Next.js "agent nudge" asking to run an upgrade command, do not run it; re-run the build.)

- [ ] **Step 4: Commit**

```bash
git add package.json package-lock.json
git commit -m "Upgrade Next.js to 16.4.5 for security fixes"
```

---

### Task 2: `secureFetch` and error kinds

**Files:**
- Create: `lib/fetch/errors.ts`, `lib/fetch/secureFetch.ts`
- Test: `tests/fetch/secureFetch.test.ts`

**Interfaces:**
- Consumes: `FetchFn` from `lib/httpUtil.ts` (`(url: string, init?: RequestInit) => Promise<Response>`).
- Produces:

```ts
// lib/fetch/errors.ts
export type FetchErrorKind =
  | "host_not_allowed" | "insecure_scheme" | "too_many_redirects" | "too_large"
  | "http_status" | "timeout" | "network"
  | "robots_disallowed" | "robots_unreachable"
  | "wrong_file_type" | "identity_missing";
export class SourceFetchError extends Error {
  constructor(readonly kind: FetchErrorKind, detail: string, readonly httpStatus?: number);
}
// Outcome names from spec §11 (download_runs.outcome).
export type FetchOutcome = "http_error" | "timeout" | "blocked" | "blocked_robots" | "verify_failed";
export function outcomeFor(err: SourceFetchError): FetchOutcome;
export function isRetryable(err: SourceFetchError): boolean;

// lib/fetch/secureFetch.ts
export const USER_AGENT_PRODUCT = "EurInrRateCollector";
export function buildUserAgent(contactUrl: string | undefined): string;
export interface SecureFetchOptions {
  allowedHosts: readonly string[];
  maxBytes: number;
  timeoutMs: number;
  userAgent: string;
  conditional?: { etag?: string | null; lastModified?: string | null };
  fetchFn?: FetchFn; // defaults to global fetch
}
export interface SecureFetchResult {
  notModified: boolean;      // true for HTTP 304; bytes is then empty
  httpStatus: number;
  finalUrl: string;
  bytes: Uint8Array;
  contentType: string | null;
  etag: string | null;
  lastModified: string | null;
  serverDate: string | null;
}
export function secureFetch(url: string, opts: SecureFetchOptions): Promise<SecureFetchResult>;
```

`SourceFetchError.message` is `` `${kind}${httpStatus ? ` (HTTP ${httpStatus})` : ""}: ${detail}` ``.

`outcomeFor`:
- `http_status` with 401/403/404/451 → `blocked`;
- other `http_status` and `network` → `http_error`;
- `timeout` → `timeout`;
- `robots_*` → `blocked_robots`;
- everything else → `verify_failed`.

`isRetryable` is true for `timeout`, `network`, `robots_unreachable`, and `http_status` with 429 or 5xx.

- [ ] **Step 1: Write the failing tests** in `tests/fetch/secureFetch.test.ts`, using a fake `fetchFn` that returns `new Response(...)` objects from a per-URL table and records the `init` it received:
  - `"returns bytes, final URL and headers for a 200 on an allowed host"` — expects `bytes` equal to the body, `finalUrl` equal to the request URL, `contentType`/`etag`/`lastModified`/`serverDate` from the headers.
  - `"sends the User-Agent and conditional headers, and uses redirect: manual"` — asserts `init.headers` has `User-Agent`, `If-None-Match`, `If-Modified-Since`; `init.redirect === "manual"`.
  - `"maps 304 to notModified with empty bytes"`.
  - `"follows a relative redirect on the same host"` — `Location: /b` from `https://pnb.bank.in/a` → `finalUrl` `https://pnb.bank.in/b`.
  - `"rejects a redirect to a look-alike host"` — for both `https://pnb.bank.in.evil.example/x` and `https://evilpnb.bank.in/x`, rejects with kind `host_not_allowed`.
  - `"rejects a protocol-relative redirect to another host"` — `Location: //other.example/x` → `host_not_allowed`.
  - `"rejects an http:// start URL and an https→http redirect"` → `insecure_scheme`.
  - `"rejects a sixth redirect"` → `too_many_redirects` (5 are allowed).
  - `"rejects a body over the cap even without Content-Length"` — a streamed body of `maxBytes + 1` bytes with no `Content-Length` → `too_large`; and with `Content-Length` claiming 10 → still `too_large`.
  - `"rejects non-2xx with http_status and the status code"` — 404 → kind `http_status`, `httpStatus` 404, `outcomeFor` → `blocked`; 503 → `outcomeFor` → `http_error`, `isRetryable` true.
  - `"maps an aborted fetch to timeout"` — fake `fetchFn` that rejects when `init.signal` aborts, `timeoutMs: 10` → kind `timeout`, retryable.
  - `"maps a thrown network error to network"` — `fetchFn` throws `TypeError("fetch failed")` → kind `network`.
  - `"buildUserAgent includes the contact URL only when set"` — `buildUserAgent("https://example.org/about")` → `"EurInrRateCollector/0.1.0 (+https://example.org/about)"`; `buildUserAgent("")` and `buildUserAgent(undefined)` → `"EurInrRateCollector/0.1.0"`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest tests/fetch/secureFetch.test.ts`
Expected: FAIL — cannot find module `../../lib/fetch/secureFetch`.

- [ ] **Step 3: Implement** `lib/fetch/errors.ts` and `lib/fetch/secureFetch.ts`. Use one `AbortSignal.timeout(timeoutMs)` for all hops and the body read. Read the body with `response.body.getReader()`, counting bytes and cancelling when the cap is exceeded. Hosts compare via `new URL(...).hostname.toLowerCase()` against the lower-cased allow-list.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx jest tests/fetch/secureFetch.test.ts`
Expected: PASS (13 tests).

- [ ] **Step 5: Commit**

```bash
git add lib/fetch/errors.ts lib/fetch/secureFetch.ts tests/fetch/secureFetch.test.ts
git commit -m "Add secureFetch: allow-listed hosts, checked redirects, size and time limits"
```

---

### Task 3: robots.txt (RFC 9309)

**Files:**
- Create: `lib/fetch/robots.ts`
- Test: `tests/fetch/robots.test.ts`

**Interfaces:**
- Consumes: `secureFetch`, `SourceFetchError`, `USER_AGENT_PRODUCT` (Task 2).
- Produces:

```ts
export interface RobotsRules { rules: { allow: boolean; pattern: string }[] }
export function parseRobots(body: string, productToken: string): RobotsRules;
export function isPathAllowed(rules: RobotsRules, pathAndQuery: string): boolean;
export type RobotsVerdict = "allowed" | "disallowed" | "unreachable";
export interface RobotsCache { get(host: string, nowMs: number): RobotsRules | "allow_all" | undefined; set(host: string, value: RobotsRules | "allow_all", nowMs: number): void }
export function createRobotsCache(ttlMs?: number): RobotsCache; // default 24 h
export function checkRobots(
  url: string,
  deps: { allowedHosts: readonly string[]; userAgent: string; cache: RobotsCache; nowMs: () => number; fetchFn?: FetchFn }
): Promise<RobotsVerdict>;
```

Rules:
- `parseRobots` uses the group(s) naming the product token, case-insensitive; otherwise the `*` group(s). Consecutive `User-agent` lines share a group, and several matching groups are merged.
- In `isPathAllowed`, the longest matching pattern wins, and `Allow` wins a tie. `*` matches any characters and a trailing `$` anchors the end. An empty `Disallow` is ignored. No match means allowed.
- `checkRobots` fetches `https://<host>/robots.txt` through `secureFetch` (500 KiB cap, 8000 ms). A 4xx (`http_status` 400–499) is cached as `"allow_all"`. Any other failure returns `"unreachable"` and is **not** cached.

- [ ] **Step 1: Write the failing tests** in `tests/fetch/robots.test.ts`:
  - `"KBC's Disallow: / blocks every path"` — `parseRobots("User-agent: *\nDisallow: /", "EurInrRateCollector")`, `isPathAllowed(r, "/ng/PUBLISHED/KBC/PDF/x.pdf")` → false.
  - `"longest match wins and Allow wins ties"` — rules `Disallow: /dam/` + `Allow: /dam/deutschebank/de/shared/pdf/` → `/dam/deutschebank/de/shared/pdf/kontakt/x.pdf` allowed, `/dam/other` disallowed.
  - `"wildcards and $ anchor"` — `Disallow: /*.pdf$` (Bank of Baroda's rule) → `/x/y.pdf` disallowed, `/business-banking/treasury/forex-card-rates` allowed, `/x.pdf?v=1` allowed.
  - `"a group naming our product token overrides *"` — `*` disallows `/`, `EurInrRateCollector` group allows `/` → allowed.
  - `"parses BOM, CRLF, upper-case directives and comments"` — body `"﻿USER-AGENT: *\r\nDISALLOW: /private # no\r\nAllow: /private/forex\r\n"` → `/private/forex/rates` allowed, `/private/x` disallowed.
  - `"404 and 406 robots responses mean allow all, cached"` — fake fetch returns 406 (IndusInd's actual answer); `checkRobots` → `"allowed"`; a second call within 24 h makes no fetch.
  - `"503 or a network error means unreachable, not cached"` → `"unreachable"` twice with two fetches.
  - `"cache expires after 24 hours"` — `nowMs` advanced by 24 h + 1 ms → fetches again.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest tests/fetch/robots.test.ts`
Expected: FAIL — cannot find module.

- [ ] **Step 3: Implement** `lib/fetch/robots.ts` as specified above.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx jest tests/fetch/robots.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 5: Commit**

```bash
git add lib/fetch/robots.ts tests/fetch/robots.test.ts
git commit -m "Add RFC 9309 robots.txt parsing, matching and caching"
```

---

### Task 4: File checks, fingerprint and text extraction

**Files:**
- Create: `lib/fetch/verify.ts`, `lib/fetch/extractText.ts`
- Modify: `lib/pdfRateWorker.ts` — move `htmlToText` and `extractPdfText` out, and re-export both from `./fetch/extractText` so existing imports keep working
- Test: `tests/fetch/verify.test.ts`

**Interfaces:**
- Consumes: `SourceFetchError` (Task 2).
- Produces:

```ts
// lib/fetch/verify.ts
export const MAX_BYTES = { pdf: 10 * 1024 * 1024, html: 5 * 1024 * 1024 } as const;
export function checkFileType(bytes: Uint8Array, format: "pdf" | "html", contentType: string | null): void; // throws wrong_file_type
export function sha256Hex(bytes: Uint8Array): string;
export function checkIdentity(text: string, marker: RegExp): void;   // throws identity_missing
export function hasPdfSignature(bytes: Uint8Array): boolean;

// lib/fetch/extractText.ts (moved, unchanged behaviour)
export function htmlToText(html: string): string;
export const extractPdfText: (data: ArrayBuffer) => Promise<string>;
```

`checkFileType` rules:
- **PDF:** the first 5 bytes are `%PDF-`. Content type is not checked, because banks mislabel PDFs.
- **HTML:**
  - the content type starts with `text/html` (case-insensitive);
  - `<html` appears (case-insensitive) within the first 64 KiB once decoded;
  - leading whitespace or a BOM is fine.

`hasPdfSignature` returns true when the bytes contain both `/ByteRange` and `/Sig`.

- [ ] **Step 1: Write the failing tests** in `tests/fetch/verify.test.ts`:
  - `"accepts a PDF by its magic bytes whatever the content type"` — `%PDF-1.7…` with `application/octet-stream` passes.
  - `"rejects an HTML error page delivered instead of a PDF"` — bytes `<!DOCTYPE html>…` with format `pdf` → `wrong_file_type`.
  - `"accepts HTML with leading blank lines (IOB, Canara)"` — `"\n\n\n\n\n<!DOCTYPE html><html>…"` with `text/html;charset=UTF-8` passes.
  - `"rejects HTML served with a non-HTML content type"` — `application/json` → `wrong_file_type`.
  - `"sha256Hex is the standard digest"` — `sha256Hex(new TextEncoder().encode("abc"))` → `"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"`.
  - `"checkIdentity rejects a captcha page"` — text `"FortiADC captcha | Please verify you are human"` with `/Bank of Baroda/i` → `identity_missing`; text containing `"Bank of Baroda"` passes.
  - `"detects a signature dictionary"` — bytes containing `/ByteRange [0 10 20 30] /Type /Sig` → true; plain PDF bytes → false.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest tests/fetch/verify.test.ts`
Expected: FAIL — cannot find module.

- [ ] **Step 3: Implement** `lib/fetch/verify.ts` (`node:crypto` `createHash("sha256")`), move the two text functions into `lib/fetch/extractText.ts`, and re-export them from `lib/pdfRateWorker.ts`.

- [ ] **Step 4: Run all tests to verify they pass**

Run: `npx jest`
Expected: PASS — the new 7 tests, and the existing `htmlToText` tests in `tests/webRateSources.test.ts` unchanged through the re-export.

- [ ] **Step 5: Commit**

```bash
git add lib/fetch/verify.ts lib/fetch/extractText.ts lib/pdfRateWorker.ts tests/fetch/verify.test.ts
git commit -m "Add file-type, identity and fingerprint checks; move text extraction to lib/fetch"
```

---

### Task 5: `downloadSource` — the checked download

**Files:**
- Create: `lib/fetch/download.ts`
- Test: `tests/fetch/download.test.ts`

**Interfaces:**
- Consumes: `secureFetch`, `buildUserAgent` (Task 2); `checkRobots`, `RobotsCache` (Task 3); `checkFileType`, `sha256Hex`, `hasPdfSignature`, `MAX_BYTES` (Task 4).
- Produces:

```ts
export interface DownloadSpec {
  url: string;
  format: "pdf" | "html";
  allowedHosts: readonly string[];
  fetchTimeoutMs?: number; // default 8000
}
export interface DownloadDeps {
  userAgent: string;
  robots: RobotsCache;
  nowMs: () => number;
  fetchFn?: FetchFn;
  conditional?: { etag?: string | null; lastModified?: string | null };
}
export interface DownloadedDocument extends SecureFetchResult {
  sha256: string;          // "" when notModified
  hasSignature: boolean;
}
export function downloadSource(spec: DownloadSpec, deps: DownloadDeps): Promise<DownloadedDocument>;
```

Order:
1. The spec's URL host must be in `allowedHosts`; otherwise throw `host_not_allowed` before any network call.
2. `checkRobots`: `"disallowed"` → `robots_disallowed`; `"unreachable"` → `robots_unreachable`.
3. `secureFetch` with `MAX_BYTES[format]`.
4. Unless `notModified`: `checkFileType`, `sha256Hex`, `hasPdfSignature`.

- [ ] **Step 1: Write the failing tests** in `tests/fetch/download.test.ts` with a fake `fetchFn` serving `/robots.txt` and the document:
  - `"downloads, checks and fingerprints an allowed PDF"` — returns `sha256` of the bytes, `hasSignature` false, `finalUrl`.
  - `"refuses a source whose own URL is off the allow-list, without any request"` — `fetchFn` never called; kind `host_not_allowed`.
  - `"refuses a path robots.txt disallows (KBC)"` — robots `Disallow: /` → `robots_disallowed`; the document URL is never requested.
  - `"treats an unreachable robots.txt as not now"` — robots 503 → `robots_unreachable`, `isRetryable` true.
  - `"passes conditional headers through and returns notModified on 304"` — `sha256` is `""`, no file-type check performed.
  - `"rejects an HTML error page in place of a PDF"` → `wrong_file_type`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest tests/fetch/download.test.ts`
Expected: FAIL — cannot find module.

- [ ] **Step 3: Implement** `lib/fetch/download.ts` as specified.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx jest tests/fetch/download.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add lib/fetch/download.ts tests/fetch/download.test.ts
git commit -m "Add downloadSource: robots, secure fetch and file checks in one call"
```

---

### Task 6: Route every Indian bank download through the checks

**Files:**
- Modify: `lib/pdfRateWorker.ts` — `RateSource` gains `allowedHosts` and `identity`; `PdfFetchLike` takes the source; `fetchBankQuote` checks identity; remove `httpFetchPdf` and `DEFAULT_FETCH_TIMEOUT_MS`
- Create: `lib/fetch/sourceFetcher.ts`
- Modify: `lib/rateService.ts` (use `secureSourceFetch`), `lib/providerQuotes.ts` (type only, if needed)
- Test: `tests/pdfRateWorker.test.ts`, `tests/webRateSources.test.ts`, `tests/providerQuotes.test.ts` (fixtures and mocks updated), plus new cases below

**Interfaces:**
- Consumes: `downloadSource`, `DownloadSpec` (Task 5); `checkIdentity` (Task 4); `createRobotsCache` (Task 3); `buildUserAgent` (Task 2).
- Produces:

```ts
// lib/pdfRateWorker.ts
export interface RateSource extends DownloadSpec {   // url, format, allowedHosts, fetchTimeoutMs
  bankId: string;
  identity: RegExp;
  inwardFeeInr: number | null;
  amountTierInr: { min: number; max: number | null };
  maxUsd?: number;
  parseUsd?: (text: string) => number | null;
  parse: (text: string) => number | null;
  parseDate: (text: string) => string | null;
}
export interface PdfFetchLike { (source: RateSource): Promise<ArrayBuffer> }

// lib/fetch/sourceFetcher.ts — production fetcher, one robots cache per process
export const secureSourceFetch: PdfFetchLike;
```

`secureSourceFetch` calls `downloadSource(source, { userAgent: buildUserAgent(process.env.WORKER_CONTACT_URL), robots, nowMs: Date.now })` and returns the bytes as a fresh `ArrayBuffer`.

`fetchBankQuote` calls `checkIdentity(text, source.identity)` straight after extracting the text, before parsing.

Per-bank values (hosts and markers confirmed against the live sites on 2026-12-14, except where noted):

| bankId | allowedHosts | identity |
|---|---|---|
| hdfc | `www.hdfc.bank.in` | `/HDFC Bank/i` (PDF prints "HDFC BANK") |
| sbi | `sbi.bank.in` | `/State Bank of India/i` (unconfirmed: SBI returns 404; confirm when accessible) |
| icici | `www.icici.bank.in` | `/ICICI Bank/i` |
| indusind | `www.indusind.bank.in` | `/IndusInd Bank/i` |
| iob | `www.iob.bank.in` | `/Indian Overseas Bank/i` |
| bob | `bankofbaroda.bank.in` | `/Bank of Baroda/i` (currently served a captcha; this check is what rejects it) |
| pnb | `pnb.bank.in` | `/Punjab National Bank/i` |
| canara | `www.canarabank.bank.in` | `/Canara Bank/i` |

- [ ] **Step 1: Update fixtures and mocks, and add the failing tests**
  - Add the bank's identity text to each bank fixture in `tests/pdfRateWorker.test.ts` (HDFC, SBI) and `tests/webRateSources.test.ts` (ICICI, IndusInd, IOB, BoB, Canara, PNB). For example, a line `"HDFC BANK LTD."` or a cell `| Canara Bank |`.
  - Change `fetchPdf` mocks to the new parameter. In `tests/providerQuotes.test.ts`, the mock at line 51 reads `source.url` instead of `url`. Inline test sources gain `allowedHosts` and `identity`.
  - New test in `tests/webRateSources.test.ts`: `"a captcha page in place of Bank of Baroda's rates is rejected as identity_missing"`. Use the BoB source with HTML `<html><body>FortiADC captcha</body></html>`; `fetchBankQuote` rejects with `SourceFetchError` kind `identity_missing`.
  - New test: `"every bank source lists its own host and an identity marker"`. Iterating `BANK_SOURCES`, assert `allowedHosts` contains `new URL(s.url).hostname` and `identity` is a `RegExp`.

- [ ] **Step 2: Run the tests to verify the new ones fail**

Run: `npx jest tests/webRateSources.test.ts tests/pdfRateWorker.test.ts tests/providerQuotes.test.ts`
Expected: FAIL — the two new tests fail; type errors on `allowedHosts`/`identity`.

- [ ] **Step 3: Implement** the `RateSource` changes and the table's values, the identity check in `fetchBankQuote`, `lib/fetch/sourceFetcher.ts`, and switch `lib/rateService.ts` from `httpFetchPdf` to `secureSourceFetch`. Remove `httpFetchPdf`; keep `lib/httpUtil.ts`, which the benchmark still uses until plan 3.

- [ ] **Step 4: Run the full checks**

Run: `npx jest && npx tsc --noEmit --incremental false && npx eslint app lib tests`
Expected: all tests pass; tsc exit 0; eslint only the existing `lib/types.ts:18` error.

- [ ] **Step 5: Live check against the real banks**

With the dev server running (`npm run dev`), run:
`curl -s "localhost:3000/api/compare?amount=1000" | python3 -c "import json,sys; d=json.load(sys.stdin); print([r['provider_id'] for r in d['results'] if not r['stale']]); print(d['failures'])"`

Expected (as of 2026-12-14):
- Fresh results for hdfc, icici, indusind, iob, pnb and canara.
- bob either in `failures` with `identity_missing` or served stale from cache.
- sbi either in `failures` with `http_status (HTTP 404)` or stale.

No request may carry a browser User-Agent.

- [ ] **Step 6: Commit**

```bash
git add lib tests
git commit -m "Download Indian bank rates only through the checked path"
```

---

## After this plan

Plans 2–6 (database, worker and scheduler, read-only website, European price lists and manual import, Docker Compose) are written after this plan is merged, against the code as it then stands.
