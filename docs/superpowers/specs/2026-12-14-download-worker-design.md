# Download Worker: Design and Architecture

**Status:** draft for review (revised after review, 2026-12-14) · **Date:** 2026-12-14
**Spec it extends:** `docs/prd-eur-inr-comparison.md` §7.4 (storage). **It replaces FR-4 and §7.5** (fetch on query with a short cache): see §2a.

## 1. Intent

Today the website itself downloads bank rate sheets while a visitor waits (behind a 10-minute cache), plus an hourly collector runs inside the web server. A slow bank (PNB and Bank of Baroda take 15–30 s) makes the page hang. Files are thrown away after parsing, nothing records whether a download really came from the bank, and a bank that stops working keeps being shown from an old copy with no age limit (SBI is still shown from 22 Nov).

We want:

- **A separate worker** that downloads every source on a schedule set in that source's own time zone, and is the only part of the system that talks to banks or writes data.
- **Downloads only from authentic, official sources**, with each file checked and kept as a record.
- **A read-only website** that shows what the worker stored: fast, and honest about how old each figure is.
- **Docker Compose** runs both.

## 2. Goals, non-goals, anti-goals

**Goals**
1. No visitor request ever triggers a download from a bank.
2. Every stored figure can be traced to the exact file, link, time and SHA-256 fingerprint it came from.
3. A download is accepted only if it came over HTTPS from the bank's own domain (every redirect included) and the file passes content checks.
4. Indian rates are fetched several times per India working day; European price lists and the ECB rate are checked daily in their own time zones; daylight-saving changes are handled.
5. A bank whose data is too old is shown as unavailable, not as current.
6. A change in a European price list is detected and flagged; it is not applied until a person approves it.
7. Operator can see each source's health at a glance.

**Non-goals**
- Running on more than one machine, or hosting the website separately from the worker (SQLite needs both on one host; see §4).
- An admin web UI (approval is done in code; see §9).
- Real fees for Wise or Revolut (they stay "sample").
- Legal-grade proof (trusted third-party timestamps, PDF signature validation). Listed in §15 as a later option.
- AI for downloading or reading files.

**Anti-goals** (a failure even if everything "works")
- Showing a wrongly parsed rate or fee as fact.
- Showing old data as if it were current.
- Getting around a bank's bot blocking (custom user agents posing as browsers, decrypting private APIs, third-party mirrors). Blocked banks are reported as blocked.

## 2a. Change to the product requirements

The PRD's FR-4 and §7.5 say a quote older than 5–10 minutes is re-fetched on the next visit, with the last good copy shown as stale if that fails. This design deliberately drops that: **no visit ever fetches**. The PRD is updated in the same change:

- **FR-4 (new wording):** each result shows its own rate date and download time. Rates are collected on a schedule by the worker. A rate older than the freshness limit (2 India working days) is shown as unavailable, never as current.
- **§7.5 (new wording):** a scheduled worker downloads, checks and stores; the website only reads.
- FR-7 is unchanged: a source that has no usable data is shown as "temporarily unavailable", with its reason.

## 3. Current state (what this replaces)

| Today | Role | Fate |
|---|---|---|
| `lib/pdfRateWorker.ts` | 8 Indian bank sources + parsers + download + PDF text | Split into `lib/sources/indianBanks.ts`, `lib/fetch/*` |
| `lib/sampleSenderModel.ts` | 9 European bank fee formulas + Wise/Revolut samples | `lib/sources/europeanBanks.ts`, `lib/sources/sampleSenders.ts` |
| `lib/benchmarkRate.ts` | ECB rate via frankfurter.dev (a third-party copy), with cache | `lib/sources/benchmark.ts`: **the ECB's own feed** (§8), no cache |
| `lib/httpUtil.ts` | `fetchWithTimeout` | Absorbed into `lib/fetch/secureFetch.ts` |
| `banks.json` (repo root) | static fee notes from Oct 2026, not used by any code | **Removed** |
| `lib/rateHistory.ts` | history tables in `data/cache.sqlite` | `lib/db/rates.ts` |
| `lib/rateService.ts`, `lib/rateCollector.ts`, `instrumentation.ts` | fetch on request + in-process hourly collector | **Removed** |
| `lib/sqliteKv.ts`, `lib/cacheStore.ts`, `lib/providerQuotes.ts` | request-time cache + stale fallback | **Removed** (no cache needed) |
| `lib/costEngine.ts`, `lib/routeRanking.ts`, `lib/historyChart.ts`, `lib/types.ts` | pure calculations | Moved unchanged to `lib/domain/` |
| `app/api/compare`, `app/api/history`, `app/page.tsx` | website | Read from the database only |

## 4. Constraints

- **Single host.** Web and worker share one SQLite file on a local Docker volume, in WAL mode, with the worker as the only writer. Network filesystems or multiple hosts would need a database server (Postgres): out of scope, but the `lib/db` layer is the only code that runs SQL, so the switch stays contained.
- **Node 22** (better-sqlite3 13 requires it), TypeScript, Jest. Read `node_modules/next/dist/docs/` before touching Next.js code (AGENTS.md).
- **Upgrade Next.js 16.4.3 → 16.4.5 first** (with `eslint-config-next`), as the first step of the build: 16.4.3 has 7 medium-severity advisories fixed in 16.4.5. Run the full test suite after the upgrade, before any other change.
- **The worker can't run the app's TypeScript directly** (Next.js `@/` import aliases, extensionless imports). It is bundled into one file with **esbuild** (new dev dependency, build-time only), with `better-sqlite3` and `pdf-parse` left external.
- Banks that block automated access today: **SBI** (404 to the app), **BNP Paribas** (503). IDFC First (encrypted API) and Kotak (JavaScript-only page) were not added. The worker reports these; it does not work around them.
- **robots.txt, checked 2026-12-14 against every source URL:** all allowed except **KBC**, whose document host `multimediafiles.kbcgroup.eu` disallows everything (`Disallow: /`). KBC therefore uses manual import (§8a). IndusInd answers its robots.txt with 406 and PNB with 404: both mean "allowed" under the standard (§8 step 4).
- The GitHub repo is public. No secrets or personal data in code, docs, or the User-Agent.

## 5. Approaches considered

| | Approach | Trade-off |
|---|---|---|
| A | Keep collecting inside the web server (today's `instrumentation.ts` collector), stop fetching on request | Least work; but downloads, parsing (pdf.js) and their failures share the web process; a restart of either restarts both; dev-server reloads complicate timers |
| **B** | **Separate long-running worker container with its own time-zone-aware scheduler** | One extra service and a build step; clean separation: web reads, worker writes; worker restarts and logs are independent; health is checkable |
| C | One-shot script run by cron (host cron or a cron container) per slot | Simple per run; but time zones/DST and catch-up after downtime are pushed into crontab lines, retries need state anyway, and host cron is outside Compose |

**Picked: B** (chosen by the project owner). A shares failure modes with the website; C spreads scheduling logic across crontab and code and handles missed runs poorly.

## 6. Architecture

```
                  ┌──────────────── docker compose (one host) ────────────────┐
                  │                                                           │
 banks / ECB ◄────┤  worker  (node dist/worker.mjs)                           │
  (HTTPS only,    │    scheduler ─► job ─► secureFetch ─► verify ─► extract   │
   own domains)   │                         │             │          │       │
                  │                         ▼             ▼          ▼       │
                  │                 data/documents/   download_runs  rates /  │
                  │                 <sha256>.gz       documents      price    │
                  │                                   (SQLite, writer) lists  │
                  │                                        │                  │
 visitors ───────►│  web  (next start)  ── read-only ──────┘                  │
                  │    /  /api/compare  /api/history  /api/status             │
                  └──────────── shared volume: /app/data ─────────────────────┘
```

### Folder layout

```
app/                         website: reads only, never downloads
  page.tsx, RateHistoryChart.tsx
  api/compare/route.ts       latest rates → costs (lib/read + lib/domain)
  api/history/route.ts       chart data
  api/status/route.ts        NEW: per-source health
worker/
  index.ts                   entry: open DB, migrate, migrate old data, start scheduler, heartbeat, graceful stop
  scheduler.ts               slot calculation per time zone, due/catch-up, retries, concurrency
  schedule.ts                timetable (§7)
  healthcheck.ts             exits 0 if heartbeat is fresh (used by Docker)
  jobs/indianBankRates.ts    download → verify → parse → sanity-check → store
  jobs/ecbBenchmark.ts       daily ECB reference rate (+ one-time 90-day backfill)
  jobs/europeanPriceLists.ts download → verify → extract fee section → compare → flag
lib/
  sources/                   WHAT to fetch: definitions only, no I/O
    indianBanks.ts           url, format, allowed hosts, identity marker, parsers, inward fee, limits
    europeanBanks.ts         price-list url, allowed hosts, identity marker, fee-section markers,
                             fee formula, approvedSectionSha
    benchmark.ts             ECB reference-rate feeds (daily + 90-day history)
    sampleSenders.ts         Wise / Revolut placeholders
  fetch/                     HOW to fetch safely
    secureFetch.ts           allow-list, manual redirects, HTTPS only, timeout, size cap, conditional GET
    verify.ts                type check, identity marker, SHA-256, optional signature presence
    extractText.ts           PDF/HTML → text (from today's extractPdfText / htmlToText)
    robots.ts                robots.txt check, cached per host per day
  db/                        the only code that runs SQL
    connection.ts            openWriter() for the worker, openReader() for the web
    migrations.ts            numbered schema migrations
    runs.ts, documents.ts, rates.ts, priceLists.ts, heartbeat.ts
  read/
    latestRates.ts           what the website shows (freshness rules, §10)
    status.ts                data for /api/status
  domain/                    pure calculations, unchanged
    costEngine.ts, routeRanking.ts, historyChart.ts, types.ts
    calendar.ts              India working days; ECB working days (Easter); used by worker and website
scripts/
  review-price-list.ts       shows a pending price-list change (§9)
  import-document.ts         manual import of a file downloaded by hand (§8a)
  release-reading.ts         accepts a held rate reading after review (§9)
tests/                       mirrors lib/ and worker/
data/                        Docker volume (git-ignored)
  rates.sqlite
  documents/<sha256>.<pdf|html>.gz
```

## 7. Schedule

All times are local wall-clock times in the source's own time zone, computed with `Intl.DateTimeFormat` (no extra library). The scheduler wakes once a minute.

| Source | Time zone | Days | Times |
|---|---|---|---|
| Indian banks (HDFC, SBI, ICICI, IndusInd, IOB, BoB, PNB, Canara) | Asia/Kolkata | India working days (below) | 09:45, 11:30, 14:00, 16:45 |
| ECB reference rate | Europe/Berlin | ECB working days | 16:30 |
| German price lists (6 banks) | Europe/Berlin | Mon–Fri | 07:00 |
| KBC | — | manual import only (§8a) | — |
| BoursoBank, Crédit Agricole Aquitaine | Europe/Paris | Mon–Fri | 07:00 |

- **India working days:** Monday–Friday, plus the 1st, 3rd and 5th Saturday of the month (the 2nd and 4th Saturdays and Sundays are bank holidays). Public holidays are not modelled: a run on a holiday finds the same rate date and stores nothing new.
- **Slot identity:** `(source, local date, local time)`. A slot runs once; it is recorded in `download_runs`, so a restart never re-runs a completed slot.
- **Slot complete:** a slot is complete when a run ended `ok` or `unchanged`, ended with a non-retryable outcome (below), or used up its retries.
- **Catch-up:** on start, and every tick, any slot from the last 24 hours that is not complete is due now. Only the latest missed slot per source is run (no burst of old slots).
- **Retries:** after a failure that might be temporary (timeout, connection error, HTTP 5xx, 429), retry after 15, 30, then 60 minutes, stopping at the source's next slot. **No retry** on 401/403/404/451, robots.txt disallow, or a failed authenticity/content/sanity check: those are recorded and wait for the next slot.
- **Back-off for blocked sources:** after 3 blocked outcomes in a row (401/403/404/451 or `blocked_robots`), the source drops to one attempt per day (its first slot) and shows as "blocked" on `/api/status`. One successful download restores its normal schedule.
- **Politeness:** at most one request at a time per host; at most 4 downloads at once overall; a 1–30 s random delay at each slot start so runs don't hit banks at exactly the same second.

## 8. Authenticity and integrity

**Authenticity level (designer's call; the owner has not yet said who needs convincing):** enough that users and the operator can trust and trace every figure: official domains, verified HTTPS, content checks and a kept original with its fingerprint. Legal-grade proof (third-party timestamps, signature validation) is a later option (§15).

Every download goes through these steps; failing any step rejects the file, records the reason, and keeps the previously stored data.

1. **Official sources only.** Each source declares `allowedHosts` (exact hostnames, e.g. `pnb.bank.in`, `www.ecb.europa.eu`). Only the publisher's own site or its own document host. Never third-party copies. This applies to the benchmark too: the ECB rate comes from `https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml` (daily) and `eurofxref-hist-90d.xml` (90-day backfill), which publish INR directly (11 Dec 2026: 100.0040, identical to the copy used today), not from frankfurter.dev.
   - **Link discovery:** some price lists sit behind a landing page whose PDF link changes (Postbank `downloads/plv.html`, ING `dokumente/…`, comdirect `formulare/…`). Such a source declares `discover: { pageUrl, linkPattern }`. The worker fetches the page through the same checks, takes the first link matching the pattern, resolves it against the page URL, and requires its host to be in `allowedHosts` too. Both the page and the PDF are recorded.
2. **HTTPS with certificate checks** (Node default; never disabled). Plain HTTP is refused, including on redirects.
3. **Redirects followed manually:** at most 5; every hop must be HTTPS and its host must be in `allowedHosts`. The final URL is recorded.
4. **Honest identification and robots.txt:** `User-Agent: RemitRankBot/<version> (+<WORKER_CONTACT_URL>)` (renamed from `EurInrRateCollector` when the product was named RemitRank). Never a browser user agent. robots.txt is honoured following the standard (RFC 9309):
   - rules for `*` (or a group naming our agent) apply; the longest matching rule wins; `*` and `$` wildcards are supported;
   - any **4xx** response (404, 403, 406, …) means everything is allowed;
   - a **5xx** response or no response means nothing is allowed for now: recorded as `blocked_robots`, tried again at the next slot;
   - redirects are followed (at most 5, same HTTPS and allow-list rules);
   - the result is cached per host for 24 hours;
   - a disallowed source is recorded as `blocked_robots` and needs manual import (§8a).
5. **Size and type limits:** max 10 MB per PDF and 5 MB per HTML page. PDFs must start with `%PDF-`; HTML must be served as `text/html` and contain `<html`.
6. **Identity marker:** the extracted text must contain the publisher's own marker (e.g. `Deutsche Bank AG`, `KBC Bank NV`, `Punjab National Bank`; the ECB feed carries `<gesmes:name>European Central Bank</gesmes:name>`), so a login page, error page or wrong document is rejected. Each marker is confirmed against a real downloaded file when the source is set up.
7. **Fingerprint and record:** SHA-256 of the exact bytes; the file is stored gzipped as `data/documents/<sha256>.<ext>.gz` (written to a temp file, then renamed), with link, final link, time, status, content type, size, `ETag`, `Last-Modified` and `Date` headers in `documents`.
8. **Conditional requests:** send `If-None-Match` / `If-Modified-Since` from the last stored copy; a `304` is recorded as `unchanged`.
9. **Signature presence (informational):** if a PDF contains a signature dictionary, record `has_signature = 1`. Validation is out of scope.

### 8a. Manual import

For a source the worker may not download (robots.txt disallows it, like KBC, or the bank blocks automated access), an operator downloads the file by hand in a browser from the bank's official site and runs:

```
npm run import-document -- <sourceId> <file> --url <the official URL it was downloaded from>
```

- The URL's host must be in the source's `allowedHosts`.
- The file goes through the same checks as a download (type, size, identity marker, fingerprint) and then the same extraction and comparison (§9).
- It is recorded with `acquired = 'manual_import'`, so the website and `/api/status` can show it as checked by hand.
- `/api/status` shows when each manual source was last imported, and flags it after 90 days.

## 9. Content checks and price-list review

**Indian bank rates** (each stored reading):
- Parsed by today's per-bank rules, including the header guards for Bank of Baroda and Canara.
- Must be a finite positive number, and within **95%–101%** of the latest ECB rate (a TT buying rate sits a little below interbank).
- Its markup against the ECB rate (`1 − rate / ECB`) must not change by more than **1.5 percentage points** from that bank's last accepted reading. This compares markups rather than raw rates, so a genuine market move doesn't trip it. Every stored reading keeps the ECB rate it was checked against (`bank_rates.benchmark_rate`), so the previous markup is always known exactly.
- **A reading that fails is held, not lost:** it goes into `held_readings` with its value, markup, ECB rate, document and reason, and the run is recorded as `sanity_failed`. A held reading never replaces the shown rate. It is accepted when either:
  - **two separate rate sheets agree:** a second held reading from a different rate sheet (different `published_key`) whose markup is within 0.3 points of the first is accepted automatically, as a real change in the bank's pricing (both move into `bank_rates`); or
  - **the operator accepts it** with `npm run release-reading -- <bankId>`, after looking at the stored document.
- While a bank has only held readings, its last accepted rate ages normally and the bank becomes "unavailable" after the freshness limit (§10). It is never locked out permanently.
- The rate date is read from the sheet where the bank prints one; `published_at` is null for a bank that prints none.
- Banks with a USD-based limit (ICICI, IndusInd) must also yield the USD rate, as today.
(The 95%/101%/1.5-point thresholds are constants the builder may tune with evidence.)

**European price lists** (fees rarely change; a wrong fee must never be applied automatically):
- Each source declares `sectionStart` / `sectionEnd` markers for its fee section (the clauses already quoted in today's code comments).
- The worker extracts that section, normalises whitespace, and computes `sectionSha`. It also parses the "valid from" date where printed.
- The approved state **lives in code**: each European bank entry has `approvedSectionSha` next to its fee formula. Approval therefore goes through git review, which also gives the audit trail.
- **Starting values:** the build computes each bank's `approvedSectionSha` from its current official document (KBC via manual import), and the reviewer confirms each extracted section matches the fee formula already in code before it is committed.
- If the downloaded `sectionSha` equals `approvedSectionSha`, all is well (a new valid-from date alone is fine).
- If it differs, the version is stored in `price_list_versions` as pending, and the website shows that bank's fee with **"price list changed, being checked"**. The old formula keeps being used.
- If the section can't be found, record `extraction_failed`; the website shows the same notice.
- `npm run review-price-list -- <bankId>` prints the approved section, the new one, a line diff and the new `sectionSha`. The reviewer updates the formula (with a test) if the fee changed, sets `approvedSectionSha`, and deploys.

## 10. What the website shows

The website opens the database **read-only** and never downloads.

- **Indian bank rates:** the latest accepted reading per bank. It is shown only if its rate date (or, if none is printed, its download time) is within **2 India working days**. Otherwise the bank is listed as "no new rate since dd Mon" and excluded from ranking. The wording doesn't claim a fault, because long Indian bank holidays (public holidays are not modelled) produce this correctly. A source in back-off shows "blocked by the bank's site". This replaces today's unlimited stale fallback.
- **ECB rate:** latest stored date. A warning shows only when a newer ECB rate should exist: the latest stored date is before the most recent ECB working day whose 16:00 CET publication is more than 2 hours past. ECB working days exclude weekends, 1 January, Good Friday, Easter Monday, 1 May, 25 and 26 December (Easter computed in `lib/domain/calendar.ts`, shared by worker and website). A long Easter weekend therefore never warns falsely.
- **No data yet** (fresh install, worker not run): the page says rates are being collected.
- **European fees:** formula from code, plus the "being checked" notice from §9 when pending. A manually imported source shows "price list checked by hand, dd Mon".
- Each figure keeps showing its rate date and download time, as today.
- `/api/status` returns, per source: last successful download, last outcome and error, consecutive failures, latest rate date or price-list valid-from, and review state; plus the worker heartbeat age. It contains no secrets and is public.

## 11. Data model (SQLite, `data/rates.sqlite`, WAL mode)

```
schema_migrations   version INTEGER PK, applied_at TEXT

download_runs       id INTEGER PK, source_id TEXT, slot_key TEXT, attempt INTEGER,
                    started_at TEXT, finished_at TEXT,
                    outcome TEXT  -- ok | unchanged | http_error | timeout | blocked |
                                  -- blocked_robots | verify_failed | parse_failed |
                                  -- sanity_failed | extraction_failed | manual_import
                    http_status INTEGER, final_url TEXT, document_sha TEXT, error TEXT
                    INDEX (source_id, started_at), UNIQUE (source_id, slot_key, attempt)

documents           sha256 TEXT PK, source_id TEXT, url TEXT, final_url TEXT,
                    content_type TEXT, bytes INTEGER, fetched_at TEXT,
                    etag TEXT, last_modified TEXT, server_date TEXT,
                    has_signature INTEGER, path TEXT,
                    acquired TEXT  -- download | manual_import

bank_rates          bank_id TEXT, published_key TEXT, published_at TEXT, day TEXT,
                    observed_ms INTEGER, rate REAL, usd_rate REAL,
                    benchmark_rate REAL,   -- ECB rate the reading was checked against
                    document_sha TEXT, run_id INTEGER, fetched_at TEXT
                    PK (bank_id, published_key), INDEX (day)
                    -- published_key = published_at, or "fetched:<UTC hour>" when undated

benchmark_rates     date TEXT PK, rate REAL, fetched_at TEXT, run_id INTEGER

held_readings       id INTEGER PK, bank_id TEXT, published_key TEXT, published_at TEXT,
                    rate REAL, usd_rate REAL, benchmark_rate REAL, markup REAL,
                    reason TEXT, document_sha TEXT, run_id INTEGER, held_at TEXT,
                    resolved TEXT  -- NULL | accepted_auto | accepted_operator | superseded

price_list_versions bank_id TEXT, section_sha TEXT, valid_from TEXT, section_text TEXT,
                    document_sha TEXT, first_seen_at TEXT, last_seen_at TEXT
                    PK (bank_id, section_sha)

worker_heartbeat    id INTEGER PK CHECK (id = 1), at TEXT, version TEXT
```

The website builds the same `Quote` shape it uses today from a `bank_rates` row plus the source definition (inward fee, amount limits, USD cap), so `lib/domain` is unchanged.

**Retention:** keep all rows. Keep all PDFs. Keep HTML snapshots for 180 days (they change often; about 25 MB/month gzipped at most). The worker prunes once a day.

## 12. Deployment

**Dockerfile** (one image, both services):
- The builder stage runs `npm run build` (website) and `npm run build:worker` (esbuild → `dist/worker.mjs`, `dist/healthcheck.mjs`).
- The runner stage copies `dist/` as well. It is otherwise unchanged (not standalone output, as today).

**docker-compose.yml:**

```yaml
services:
  web:
    build: .
    command: ["node_modules/.bin/next", "start", "-H", "0.0.0.0", "-p", "3000"]
    ports: ["3030:3000"]
    volumes: [cache-data:/app/data]
    restart: unless-stopped
    healthcheck: (unchanged: GET /)
  worker:
    build: .
    command: ["node", "dist/worker.mjs"]
    volumes: [cache-data:/app/data]
    environment:
      WORKER_CONTACT_URL: ${WORKER_CONTACT_URL:-}
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "node", "dist/healthcheck.mjs"]   # heartbeat younger than 3 minutes
      interval: 60s
volumes:
  cache-data:        # existing volume name kept so collected history survives
```

- `DATA_DIR` (default `./data`) is the one shared setting.
- If `WORKER_CONTACT_URL` is empty, the User-Agent carries no contact link.
- The worker stops cleanly on SIGTERM: it finishes or abandons the in-flight download and closes the database.

**Local development:**
- Run `npm run dev` (website) and `npm run worker` (esbuild build, then run) in two terminals.
- `npm run worker -- --once <sourceId>` runs a single source immediately, for testing and debugging.

## 13. Migration from today

0. Next.js is upgraded to 16.4.5 first (§4).
1. On first start, the worker creates `rates.sqlite`. It backfills the ECB rate from the ECB's own 90-day file whenever `benchmark_rates` has fewer than 20 rows (so once in practice). This replaces the frankfurter.dev history, which is **not** copied.
2. If `data/cache.sqlite` exists, its `bank_rate_history` rows are copied into `bank_rates` with no document link. Each row's `benchmark_rate` is set to the ECB rate for the same or nearest earlier date. The old file is left in place for the operator to delete.
3. `instrumentation.ts`, the request-time cache and the stale fallback are removed in the same change. The website switches to read-only at that point. The PRD is updated as in §2a.
4. `banks.json` is deleted.

## 14. Testing

Unit tests (Jest, no network):
- **Scheduler:** slot times in each time zone, including the Europe daylight-saving changes (29 Mar 2026, 25 Oct 2026); due and catch-up logic; retry stops at the next slot; a completed slot is never re-run after a restart.
- **Calendar:** India: 2nd/4th Saturdays and Sundays are off; 1st/3rd/5th Saturdays are on. ECB: Good Friday and Easter Monday 2026/2027, 1 May, 25/26 Dec are off.
- **robots.txt:** longest match wins; `*` and `$` wildcards; 4xx → allowed; 5xx/unreachable → blocked for now; redirects followed; KBC's `Disallow: /` blocks it.
- **secureFetch:** rejects an off-domain redirect, HTTPS→HTTP, more than 5 redirects and oversized bodies; sends conditional headers; maps 304 to unchanged.
- **verify:** wrong magic bytes, missing identity marker, HTML error page; SHA-256 is stable.
- **Parsers:** today's fixtures move over unchanged. New fixtures are **short text extracts** (the rows and headers a parser needs), never whole bank documents: the repo is public and the documents are the banks' copyright.
- **Sanity checks:** an out-of-range rate and a too-large markup change are held with their values; two agreeing held readings from different sheets are accepted; a held reading from the same sheet is not counted twice; operator release works.
- **Back-off:** 3 blocked outcomes → once a day; one success → normal schedule.
- **Manual import:** a host outside `allowedHosts` is rejected; a valid file is recorded as `manual_import`.
- **Price lists:** unchanged section → ok; changed section → pending; missing markers → extraction_failed.
- **DB repos:** against `:memory:`.
- **Read path:** the 2-working-day cutoff, no-data state, the pending-review notice, and the ECB warning (none over Easter 2027, shown on an ordinary Tuesday evening with only Friday's rate).

Integration:
- `docker compose up`: both services healthy; `/api/status` shows a run per source within one tick of `--once`.
- Restart the worker mid-day: no duplicate slot runs.

## 15. Later options (not in this build)

- Legal-grade proof: RFC 3161 trusted timestamps on each document fingerprint; PAdES signature validation for signed PDFs.
- Postgres, if web and worker ever need to run on different hosts.
- Alerts (email or chat) when a source fails three slots in a row or a price list changes.
- An admin page for price-list review (needs login).
- Permitted access for SBI / BNP / IDFC / Kotak via the banks themselves.

## 16. Calls made in this design (please check)

1. Authenticity level as in §8: trust and traceability, not legal-grade proof (owner hasn't yet said who needs convincing).
2. Indian run times 09:45, 11:30, 14:00, 16:45 IST; European price lists 07:00 local on weekdays; ECB 16:30 Berlin.
3. Stale cutoff: 2 India working days for bank rates.
4. Price-list approval lives in code (`approvedSectionSha`), reviewed through git; no admin UI.
5. Original files on disk under `data/documents/`, details in SQLite; HTML kept 180 days, PDFs forever.
6. New database file `data/rates.sqlite`; old history copied over; old file not deleted automatically.
7. `/api/status` is public.
8. Sanity thresholds: 95%–101% of ECB; markup may change at most 1.5 percentage points between readings; two sheets agreeing within 0.3 points accept a new level.
9. ECB rate from the ECB's own feed instead of frankfurter.dev; the frankfurter history is not migrated.
10. KBC via manual import, flagged after 90 days without one.
11. Blocked sources back off to once a day after 3 blocks in a row.

## 17. Left to the builder

Exact function signatures; log format (JSON lines to stdout suggested); how the scheduler's clock is injected for tests; esbuild flags; the robots.txt parser (small hand-written one is fine); the order of jobs within a slot.
