# RemitRank

RemitRank is a EUR → INR transfer cost comparison tool (this repository: `Cross-Border-Payments`). It compares Indian banks' published forex card rates against the ECB reference rate and ranks the ways of sending money by what you'd actually receive — not by the rate they advertise.

See `docs/prd-eur-inr-comparison.md` for the product requirements, `docs/superpowers/specs/2026-12-14-download-worker-design.md` for the current architecture, and `docs/superpowers/plans/` for how each piece was implemented (task-by-task plans with tests specified up front).

## How it works

Two processes share one SQLite database, `data/rates.sqlite`:

- **The worker** (`worker/`) is the only part that downloads anything or writes rates. On a fixed timetable it collects:
  - the **ECB reference rate** from the ECB's own daily feed, on ECB working days at 16:30 Europe/Berlin (on first start it also backfills the last 90 days);
  - **Indian bank rates** — HDFC, SBI, ICICI, IndusInd, IOB, Bank of Baroda, PNB and Canara — from each bank's own published rate card (PDF or HTML), on India working days at 09:45, 11:30, 14:00 and 16:45 Asia/Kolkata.

  Downloads go only to each source's own allowed host, respect `robots.txt`, and are size- and time-limited. A new reading that sits outside 95–101% of the ECB rate, or whose markup over the ECB rate jumps sharply from the previous reading, is **held** rather than shown, until someone reviews it (see `release-reading` below).
- **The website** (Next.js, `app/`) opens the database read-only and never downloads. A bank rate is shown for up to 2 India working days after its rate-card date; after that the bank is listed as unavailable. Until the worker has stored its first rates, the site says rates are being collected.

The "sending from" options are real euro-area banks with the outbound-transfer fees from their published price lists (`lib/sources/europeanBanks.ts`), plus a few illustrative placeholders that are always marked as samples.

## Requirements

- Node.js 22+ (the worker bundle targets Node 22; the Docker image uses Node 22)
- A C/C++ toolchain and Python if `npm install` has to compile `better-sqlite3` from source (no prebuilt binary for your platform)
- Internet access for the worker; the website itself makes no outbound calls

## Setup

```bash
npm install
```

## Running it locally

Start the worker and the website in two terminals:

```bash
npm run worker   # bundles worker/ into dist/ and runs the schedule until stopped
npm run dev      # the website, on http://localhost:3000
```

The worker runs whatever is due on its timetable. To collect one source right away instead (and then exit), use `--once` with a source id — `ecb`, `ecb-backfill`, or a bank id such as `hdfc` or `sbi`:

```bash
npm run build:worker
node dist/worker.mjs --once ecb
node dist/worker.mjs --once hdfc
```

Settings (environment variables, both optional):

| Variable | Default | Used by |
|---|---|---|
| `DATA_DIR` | `./data` | worker and website: where `rates.sqlite` and downloaded documents live |
| `WORKER_CONTACT_URL` | — | worker: added to its User-Agent (`+<url>`) so banks can see who is fetching |

If an older `data/cache.sqlite` exists, the worker copies its rate history into `rates.sqlite` once on start.

### API

```bash
curl "http://localhost:3000/api/compare?amount=1000"   # ranked comparison (503 while rates are being collected)
curl "http://localhost:3000/api/history?days=30"       # daily bank and ECB rates, 1–365 days
curl "http://localhost:3000/api/status"                # per-source health, held readings, worker heartbeat
```

### Reviewing held readings

```bash
npm run release-reading -- hdfc        # list HDFC's held readings
npm run release-reading -- hdfc 12     # accept reading #12 after checking it
```

## Checks

```bash
npm test            # Jest, run once
npm run test:watch  # re-run on change
npm run lint        # ESLint
npx tsc --noEmit    # type-check
```

All business logic (`lib/`, `worker/`) is unit-tested with Jest without touching the network: tests inject fake fetch, clock and file dependencies. Lint and the type-check come back clean.

Two things to know:

- `tsc --noEmit` on a fresh clone reports `Cannot find name 'LayoutProps'` until Next has generated its route types. Run `npm run dev`, `npm run build` or `npx next typegen` once first.
- `tests/read/reader.test.ts` checks what happens when the database can't be opened, by removing write permission from a directory. Root ignores file permissions, so run the tests as a normal user (in a container too).

### End-to-end tests (Playwright)

```bash
npx playwright install chromium                         # once
npm run test:e2e                                        # build, then test a local copy
E2E_BASE_URL=https://example.com npm run test:e2e:remote  # test a deployment
```

`npm run test:e2e` builds the site and starts it twice with `next start`, on ports 3100 and 3101. Port 3100 reads a database seeded fresh for each run (`e2e/fixtures/seed.ts`): five banks with today's rate, one stale bank, one blocked bank and one with no rate. Port 3101 has an empty data folder, to check the "collecting" state. The tests use a real browser at desktop and phone sizes. They cover the calculator against the formulas and the API, limits, bad input, the unavailable list and the chart, and check there are no console errors.

With `E2E_BASE_URL` set, no server is started, and tests tagged `@local` (exact seeded values, empty data) are skipped. The rest compare the page with the deployment's own API, so they hold for whatever data it has. Both modes only load pages and send GET requests. A failing test leaves a screenshot and trace in `e2e/.results/`, and the HTML report is in `e2e/.report/` (`npx playwright show-report e2e/.report`).

## Deploying with Docker

```bash
docker compose up -d --build
```

This builds one production image (`npm run build` and `npm run build:worker` inside the container, so `better-sqlite3`'s native module compiles for the container's own platform) and starts two services from it, both with `/app/data` on the named volume `cache-data`:

- **`web`** — the website, on `http://localhost:3030`. Healthy while `/` answers.
- **`worker`** — the collector. Healthy while its heartbeat, written every minute, is less than 3 minutes old. On first start it backfills 90 days of ECB rates; bank rates then arrive at the next slot on the timetable.

To fill the database straight away rather than waiting for the next slot, or to pass `WORKER_CONTACT_URL` (set it in your shell or a `.env` file next to `docker-compose.yml`):

```bash
docker compose exec worker node dist/worker.mjs --once hdfc
docker compose exec worker node dist/release-reading.mjs hdfc   # list held readings
```

Upgrading from the single-service setup (service `app`): run `docker compose up -d --build --remove-orphans` so the old `app` container is removed and its port freed. The data volume is kept.

Not using `output: "standalone"` on purpose: its dependency tracer dropped `pdfjs-dist`'s optional `@napi-rs/canvas` dependency (needed at runtime even for text-only PDF extraction). Shipping the full `node_modules` avoids re-litigating that for every native dependency.

## Project layout

- `worker/` — the worker: timetable (`schedule.ts`), slot planning and retries (`planner.ts`, `runner.ts`), sanity checks and held readings (`sanity.ts`, `releaseReading.ts`), one job per kind of source (`jobs/`), and the Docker health check.
- `lib/sources/` — what to collect and how to read it: the ECB feeds, each Indian bank's rate card and parser, European banks' published fees, sample senders.
- `lib/fetch/` — safe downloading: host allow-lists, size and time limits, `robots.txt`, document verification, PDF text extraction.
- `lib/db/` — everything that runs SQL against `rates.sqlite`: connections, migrations, rates, runs, heartbeat, held readings, stored documents, the legacy-history import.
- `lib/read/` — the website's read side: the shared read-only connection, freshness rules, the comparison and `/api/status`.
- `lib/domain/` — pure calculations: the India/ECB working-day calendar, the cost engine, route ranking, chart data.
- `app/` — the Next.js website: the page, the rate-history chart and the `/api/compare`, `/api/history` and `/api/status` routes.
- `scripts/` — the worker bundler (`build-worker.mjs`) and the `release-reading` command.
- `tests/` — mirrors `lib/` and `worker/`.
- `Design/` — the landing-page design mockup the UI is based on (not part of the build).
- `docs/` — the product spec, the architecture spec and the implementation plans; `docs/superpowers/README.md` describes the development workflow (plan → TDD build → review → finish).
