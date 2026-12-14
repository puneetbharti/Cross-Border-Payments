# Read-only Website Implementation Plan (plan 4)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The website reads only what the worker stored in `rates.sqlite`.
- It never downloads anything.
- It hides a bank rate older than 2 India working days, with the reason.
- It warns only when a newer ECB rate should exist.
- It says "rates are being collected" on a fresh install.
- It publishes per-source health at `/api/status`.

The request-time fetching, the in-server collector and the old cache are removed. The files then move into the layout spec §6 describes.

**Architecture:**
- A new `lib/read/` holds pure functions from a read-only `Db` (or `null`) and a clock to plain data: comparison, status and history.
- The route handlers open one shared read-only connection (`lib/read/reader.ts`) and turn that data into JSON. The page keeps its own calculations (`lib/domain`).
- Bank quotes are built from a stored reading plus the source's definition (inward fee, amount limits, USD cap), so the `Quote` shape and the cost engine don't change.

**Tech Stack:** Next.js 16.4.5 route handlers (read `node_modules/next/dist/docs/` before touching them, per AGENTS.md), `lib/db` (plan 2), `lib/domain/calendar.ts` (plan 3), Jest.

**Spec:** `docs/superpowers/specs/2026-12-14-download-worker-design.md`. This plan covers:
- §2 goals 1, 5 and 7;
- §2a, the PRD change;
- §3, the table of what is removed or moved;
- §10, what the website shows;
- §13 steps 3–4;
- §14, the read-path tests.

It does not cover European price-list notices (plan 5) or Docker Compose (plan 6). Until plan 6, `docker compose up` runs the website without a worker, and it will say rates are being collected.

## Global Constraints

- **No downloading.** Nothing under `app/` or `lib/read/` may import `lib/fetch/*`, `worker/*`, `pdf-parse`, or the worker job files. A test enforces this.
- **Read-only database.** The website opens `rates.sqlite` through `openReader` only. It never calls `openWriter` and never writes.
- **Freshness:**
  - A bank rate is shown only if at most **2 India working days** have passed after its rate day: the number of India working days `d` with `rateDay < d ≤ today` must be ≤ 2. Both days are IST.
  - The rate day is `day` from `bank_rates`. That is the printed date, or the download time when the bank prints none.
  - An older rate is listed as **"no new rate since dd Mon"** (for example "no new rate since 11 Dec") and excluded from the ranking.
- **Blocked banks:** a bank in back-off (3 `blocked`/`blocked_robots` runs in a row) with no fresh rate is listed as **"blocked by the bank's site"**. A bank with no rate ever stored is listed as **"no rate collected yet"**.
- **ECB warning:** shown only when the latest stored ECB date is before the most recent ECB working day whose 16:00 Europe/Berlin publication is more than 2 hours past.
- **No data:**
  - Shown when there is no database, a schema the website can't read, or no ECB rate stored.
  - `/api/compare` answers 503 with `{ "error": "collecting", "message": "Rates are being collected. Please check back in a few minutes." }`, and the page shows that message.
  - `/api/history` returns empty series.
  - `/api/status` returns `sources: []` and `heartbeat: null`.
- **`/api/status`:** public, read-only, with no secrets, no file paths and no document contents.
- **Response changes:**
  - `/api/compare` drops `results[].stale` and `benchmark.stale`, adds `benchmark.overdue: boolean`, and replaces `failures: {bankId, error}[]` with `unavailable: {bankId, reason}[]`.
  - Every other field keeps its name and meaning.
- **PRD wording:** FR-4 and §7.5 are rewritten with the exact wording in spec §2a.

## Review Focus

1. **Long weekends and holidays.**
   - A rate dated Fri 11 Dec 2026 is still shown on Mon 14 and Tue 15 Dec; on Wed 16 Dec it is "no new rate since 11 Dec".
   - Sat 12 (2nd Saturday) and Sun 13 don't count.
   - Over Easter 2027 the ECB warning must not appear on Good Friday or Easter Monday. (Task 1)
2. **India time near midnight.** At 23:30 IST, "today" is the IST date, not the UTC date; a UTC-based "today" shifts the 2-day cut-off by one day. (Task 1)
3. **The worker never ran, or the database is from newer code.** Every API answers its "collecting" state instead of a 500, and the page shows a sentence, not an error box. (Tasks 2–4)
4. **A bank with a rate and a back-off at once.** A fresh rate is still shown even if the latest runs were blocked. The "blocked" wording appears only when there is no fresh rate to show. (Task 2)
5. **USD-capped banks after the move to stored readings.** ICICI and IndusInd must still cap the amount at USD 25,000 × the stored USD rate. A stored reading without `usd_rate` (copied history) is excluded with a reason, never shown uncapped. (Task 2)

---

### Task 1: Freshness and ECB-overdue rules

**Files:**
- Create: `lib/read/freshness.ts`
- Test: `tests/read/freshness.test.ts`

**Interfaces:**
- Consumes: `isIndiaWorkingDay`, `isEcbWorkingDay`, `addDays`, `localParts` and `zonedTimeToUtcMs` from `lib/domain/calendar.ts`.
- Produces:
  - `MAX_INDIA_WORKING_DAYS = 2`
  - `indiaToday(nowMs: number): string`
  - `indiaWorkingDaysAfter(rateDay: string, today: string): number`
  - `isRateFresh(rateDay: string, nowMs: number): boolean`
  - `shortDate(day: string): string` (`"2026-12-11"` → `"11 Dec"`)
  - `latestExpectedEcbDate(nowMs: number): string`
  - `ecbOverdue(latestStoredDate: string, nowMs: number): boolean`

- [ ] **Step 1: Write the failing tests**

```ts
const at = (iso: string) => Date.parse(iso);
it("counts India working days after the rate day", () => {
  expect(indiaWorkingDaysAfter("2026-12-11", "2026-12-14")).toBe(1); // Sat 12 (2nd) and Sun 13 off
  expect(indiaWorkingDaysAfter("2026-12-11", "2026-12-16")).toBe(3);
  expect(indiaWorkingDaysAfter("2026-12-14", "2026-12-14")).toBe(0);
});
it("a Friday rate is fresh until Tuesday and stale on Wednesday", () => {
  expect(isRateFresh("2026-12-11", at("2026-12-15T12:00:00Z"))).toBe(true);
  expect(isRateFresh("2026-12-11", at("2026-12-16T05:00:00Z"))).toBe(false);
});
it("today is the IST date near midnight", () => {
  expect(indiaToday(at("2026-12-15T18:00:00Z"))).toBe("2026-12-15"); // 23:30 IST
  expect(indiaToday(at("2026-12-15T18:31:00Z"))).toBe("2026-12-16"); // 00:01 IST
});
it("shortDate", () => expect(shortDate("2026-12-11")).toBe("11 Dec"));
it("ECB: expected date is the last working day published more than 2 hours ago", () => {
  expect(latestExpectedEcbDate(at("2026-12-14T16:59:00Z"))).toBe("2026-12-11"); // Mon 17:59 Berlin: not yet
  expect(latestExpectedEcbDate(at("2026-12-14T17:00:00Z"))).toBe("2026-12-14"); // Mon 18:00 Berlin
});
it("no ECB warning over Easter 2027", () => {
  // Thu 25 Mar 2027 stored; Good Friday 26, Easter Monday 29 Mar are not ECB days
  for (const iso of ["2027-03-26T19:00:00Z", "2027-03-29T19:00:00Z", "2027-03-30T15:00:00Z"]) expect(ecbOverdue("2027-03-25", at(iso))).toBe(false);
  expect(ecbOverdue("2027-03-25", at("2027-03-30T17:00:00Z"))).toBe(true); // Tue 19:00 CEST
});
it("warns on an ordinary Tuesday evening with only Friday's rate", () => {
  expect(ecbOverdue("2026-12-11", at("2026-12-15T18:00:00Z"))).toBe(true);
  expect(ecbOverdue("2026-12-14", at("2026-12-15T14:00:00Z"))).toBe(false); // Tue 15:00 Berlin
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx jest tests/read/freshness.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `lib/read/freshness.ts`**

`latestExpectedEcbDate` starts at the Berlin date of `nowMs` and walks back day by day. It returns the first ECB working day `D` for which `zonedTimeToUtcMs(D, "16:00", "Europe/Berlin") + 2 h ≤ nowMs`.

- [ ] **Step 4: Run the tests**

Run: `npx jest tests/read && npx tsc --noEmit --incremental false`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add lib/read tests/read
git commit -m "Add the website's freshness and ECB-overdue rules"
```

### Task 2: What the comparison shows

**Files:**
- Modify: `lib/pdfRateWorker.ts`. Add `buildQuote`, and have `fetchBankQuote` use it until Task 4 removes `fetchBankQuote`.
- Create: `lib/read/comparison.ts`
- Test: `tests/read/comparison.test.ts`

**Interfaces:**
- Consumes:
  - Task 1;
  - `latestBankRates`, `latestBenchmark`, `BankRateRow` and `recentRuns` from plan 2;
  - `BANK_SOURCES` and `RateSource`.
- Produces:
  - `buildQuote(source: RateSource, reading: { rate: number; usdRate: number | null; publishedAt: string | null; fetchedAt: string }, benchmarkRate: number): Quote`. It is the same arithmetic as today's `fetchBankQuote`. It throws if `source.maxUsd` is set and `usdRate` is null.
  - `type Comparison = { state: "collecting" } | { state: "ready"; benchmark: { rate: number; asOf: string; overdue: boolean }; quotes: Quote[]; unavailable: { bankId: string; reason: string }[] }`
  - `loadComparison(db: Db | null, nowMs: number, sources?: RateSource[]): Comparison`. Its rules:
    - `db === null` or no ECB rate gives `collecting`.
    - For each source, the latest row is shown if `isRateFresh(row.day)`.
    - Otherwise the reason is the first of these that applies:
      - backed off (the last 3 runs are `blocked`/`blocked_robots`): `blocked by the bank's site`;
      - a row exists: `no new rate since <shortDate(row.day)>`;
      - otherwise: `no rate collected yet`.
    - A fresh row that `buildQuote` rejects (a USD cap without `usd_rate`) is listed as `rate sheet incomplete (USD rate missing)`.

- [ ] **Step 1: Write the failing tests** (`openWriter(":memory:")` to seed; `loadComparison` gets the same handle)

```ts
it("collecting when there is no database or no ECB rate", () => {
  expect(loadComparison(null, NOW)).toEqual({ state: "collecting" });
  expect(loadComparison(db, NOW)).toEqual({ state: "collecting" });
});
it("shows fresh rates as quotes built from the stored reading", () => {
  // ECB 2026-12-11 100.004; hdfc 97.37 on 2026-12-14; NOW = 2026-12-14T12:00Z
  // → quotes[0] matches { provider_id: "hdfc", quoted_rate: 97.37, published_at, fetched_at, provenance: "official_document" }
  // benchmark { rate: 100.004, asOf: "2026-12-11", overdue: false }
});
it("an old rate is excluded with 'no new rate since 11 Dec'", () => { /* hdfc day 2026-12-11, NOW Wed 2026-12-16 → unavailable */ });
it("blocked wording only when there is no fresh rate", () => {
  // sbi: 3 blocked runs, no rate → "blocked by the bank's site"
  // hdfc: 3 blocked runs but fresh rate → shown as a quote
});
it("a bank with nothing stored is 'no rate collected yet'", () => {});
it("USD-capped banks keep their cap; a reading without a USD rate is excluded", () => {
  // icici rate 97.35 usd 85 → amount_tier.max === (25000 * 85) / 97.35
  // indusind rate 97 usd null → unavailable "rate sheet incomplete (USD rate missing)"
});
it("the ECB warning follows ecbOverdue", () => { /* ECB 2026-12-11, NOW Tue 2026-12-15T18:00Z → overdue true */ });
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx jest tests/read/comparison.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `buildQuote` and `lib/read/comparison.ts`**

- [ ] **Step 4: Run the tests**

Run: `npx jest && npx tsc --noEmit --incremental false`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add lib tests
git commit -m "Build the comparison from stored readings with freshness rules"
```

### Task 3: Source health for /api/status

**Files:**
- Create: `lib/read/status.ts`
- Test: `tests/read/status.test.ts`

**Interfaces:**
- Consumes: `latestRunPerSource`, `lastSuccessfulRun`, `recentRuns`, `latestBankRate`, `latestBenchmark`, `unresolvedHeld`, `readHeartbeat` and `heartbeatAgeMs` from plan 2.
- Produces:
  - `interface SourceStatus { sourceId: string; lastSuccessAt: string | null; lastRunAt: string | null; lastOutcome: string | null; lastError: string | null; consecutiveFailures: number; blocked: boolean; latestRateDate: string | null; heldReadings: number }`
  - `interface Status { heartbeat: { at: string; ageSeconds: number; version: string } | null; sources: SourceStatus[] }`
  - `loadStatus(db: Db | null, nowMs: number, sourceIds: readonly string[]): Status`. It reports every listed source, including ones that never ran.
    - `consecutiveFailures` counts the newest runs until the first success (`ok`, `unchanged` or `manual_import`), looking back at most 20 runs.
    - `latestRateDate` is the bank's latest `day`, or the latest ECB `date` for `ecb`.

- [ ] **Step 1: Write the failing tests**

```ts
it("is empty without a database", () => expect(loadStatus(null, NOW, ["hdfc"])).toEqual({ heartbeat: null, sources: [] }));
it("reports each source's runs, failures, back-off, rate date and held readings", () => {
  // hdfc: ok then timeout → consecutiveFailures 1, lastOutcome "timeout", lastSuccessAt = ok run's finishedAt, latestRateDate "2026-12-14"
  // sbi: blocked ×3 → blocked true, consecutiveFailures 3
  // pnb: one held reading → heldReadings 1
  // ecb: latestRateDate = latest benchmark date
  // canara: never ran → all nulls, 0, false
});
it("reports the heartbeat age in seconds", () => { /* writeHeartbeat 10:00:00, NOW 10:01:30 → ageSeconds 90 */ });
it("never exposes paths or document contents", () => { /* JSON.stringify(status) has no "documents/" and no "<html" */ });
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx jest tests/read/status.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `lib/read/status.ts`**

- [ ] **Step 4: Run the tests**

Run: `npx jest && npx tsc --noEmit --incremental false`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add lib/read tests/read
git commit -m "Add per-source health for /api/status"
```

### Task 4: Switch the website to read-only and remove request-time fetching

**Files:**
- Create: `lib/read/reader.ts`, `app/api/status/route.ts`, `tests/read/boundary.test.ts`
- Modify:
  - `app/api/compare/route.ts`, `app/api/history/route.ts` and `app/page.tsx`
  - `lib/pdfRateWorker.ts` (remove `fetchBankQuote` and `PdfFetchLike`)
  - `tests/pdfRateWorker.test.ts` and `tests/webRateSources.test.ts`: the same fixtures, now through `readRateDocument` + `buildQuote`
  - `tests/db/legacyImport.test.ts`: build the legacy fixture with plain SQL in the old schema
  - `docs/prd-eur-inr-comparison.md`: FR-4 and §7.5 as in spec §2a
- Delete:
  - `instrumentation.ts`
  - `lib/rateService.ts`, `lib/rateCollector.ts`, `lib/providerQuotes.ts`, `lib/cacheStore.ts`, `lib/sqliteKv.ts`, `lib/benchmarkRate.ts`, `lib/rateHistory.ts`, `lib/fetch/sourceFetcher.ts` and `lib/httpUtil.ts`
  - `banks.json`
  - the tests of the deleted modules (`benchmarkRate`, `cacheStore`, `httpUtil`, `providerQuotes`, `rateCollector`, `rateHistory`, `sqliteKv`)

**Interfaces:**
- Consumes: Tasks 1–3; `openReader` and `ratesDbPath`; `getRateHistory` (plan 2); `BANK_SOURCES`.
- Produces:
  - `getReader(): Db | null` caches a non-null handle and retries `openReader` on each call while the result is null.
  - `FetchFn` moves to `lib/fetch/secureFetch.ts`; `download.ts`, `robots.ts` and `worker/jobContext.ts` import it from there.
  - `GET /api/compare?amount=` keeps the current fields per result except `stale`. It adds `benchmark.overdue` and `unavailable`, and answers 503 `collecting` as in the Global Constraints. A bad amount still gives 400.
  - `GET /api/history?days=` keeps the same response shape, with empty series when collecting.
  - `GET /api/status` returns `loadStatus(getReader(), Date.now(), [...BANK_SOURCES.map(s => s.bankId), "ecb"])` with `Cache-Control: no-store`.
- Changes to `app/page.tsx`:
  - drop every `stale` use;
  - under the reference-rate line, show "ECB reference rate for the latest working day not yet received; showing dd Mon" when `benchmark.overdue`;
  - list `unavailable` as `Name: reason` lines, replacing "Temporarily unavailable: …";
  - on `error === "collecting"`, show `message` in the normal text colour instead of the error box.

- [ ] **Step 1: Write the failing boundary test**

```ts
it("the website never imports download or worker code", () => {
  // walk app/ and lib/read/ (.ts/.tsx); for each import specifier assert it does not match
  // /lib\/fetch\/|\/worker\/|^pdf-parse$|rateService|rateCollector|providerQuotes/
});
it("instrumentation.ts and banks.json are gone", () => { /* fs.existsSync false */ });
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx jest tests/read/boundary.test.ts`
Expected: FAIL. `app/api/compare/route.ts` imports `@/lib/rateService`, and `instrumentation.ts` exists.

- [ ] **Step 3: Read the Next.js route-handler guide**

Read `node_modules/next/dist/docs/` (the route handler and `cacheComponents` pages). Then rewrite the three routes and `app/page.tsx`, delete the retired files, and migrate the tests as listed.

- [ ] **Step 4: Run everything**

Run: `npx jest && npx tsc --noEmit --incremental false && npx eslint app lib worker scripts tests && npx next build`
Expected:
- all tests pass and tsc exits 0;
- ESLint shows only the existing `lib/types.ts:18` error;
- the build lists `/` as static, and `/api/compare`, `/api/history` and `/api/status` as dynamic.

- [ ] **Step 5: Live check on the plan 3 scratch data**

Start the dev server with the worker's data folder, `DATA_DIR=<scratch>/live-worker npm run dev -- -p 3031`, so it doesn't clash with the owner's server on 3000. Then:
- `curl localhost:3031/api/compare?amount=1000`:
  - hdfc, icici, iob, pnb and canara are listed as quotes;
  - indusind, bob and sbi are listed in `unavailable` with reasons;
  - `benchmark.overdue` is `false` before 18:00 Berlin on a working day and `true` after it, while the 14 Dec ECB rate is missing.
- `curl localhost:3031/api/status` lists all 9 sources with a heartbeat.
- `curl localhost:3031/api/history?days=30` gives series.
- Start the server with an empty `DATA_DIR`: `/api/compare` answers 503 `collecting`, and the page shows the sentence.
- Stop the server you started (its pid only).

- [ ] **Step 6: Commit**

```bash
git add -A app lib tests docs instrumentation.ts banks.json
git commit -m "Serve the website read-only from rates.sqlite; remove request-time fetching"
```

### Task 5: Move files into the spec's layout

**Files:**
- Move (`git mv`), updating imports only, with no change in behaviour:

  | From | To |
  |---|---|
  | `lib/pdfRateWorker.ts` | `lib/sources/indianBanks.ts` |
  | `lib/sampleSenderModel.ts` | split into `lib/sources/europeanBanks.ts` (the 9 bank senders and the fee formulas) and `lib/sources/sampleSenders.ts` (the Wise and Revolut placeholders and `getAllSenders`, `DEFAULT_SENDER` and `computeSenderAddOn`) |
  | `lib/costEngine.ts`, `lib/routeRanking.ts`, `lib/historyChart.ts`, `lib/types.ts` | `lib/domain/` |
  | each module's tests | the mirroring `tests/sources/` and `tests/domain/` |

**Interfaces:**
- Every export keeps its name. Only import paths change.

- [ ] **Step 1: Move and fix imports**

Run: `npx tsc --noEmit --incremental false`
Expected: 0 errors after the import updates.

- [ ] **Step 2: Run everything**

Run: `npx jest && npx eslint app lib worker scripts tests && npx next build && npm run build:worker`
Expected: the same test count as after Task 4; the build and worker bundle succeed.

- [ ] **Step 3: Commit**

```bash
git add -A lib tests app worker scripts
git commit -m "Move sources and pure calculations into lib/sources and lib/domain"
```

---

Plan 5 (European price lists and manual import) and plan 6 (Docker Compose running web and worker) follow.
