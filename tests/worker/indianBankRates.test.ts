import { unresolvedHeld } from "../../lib/db/heldReadings";
import { insertBankRate, latestBankRate, upsertBenchmark } from "../../lib/db/rates";
import type { RateSource } from "../../lib/sources/indianBanks";
import { indianBankJob } from "../../worker/jobs/indianBankRates";
import { fakeSite, makeContext, notFound } from "./helpers";

const URL_ = "https://bank.example.in/rates.html";
const ROBOTS = "https://bank.example.in/robots.txt";
const source: RateSource = {
  bankId: "testbank",
  url: URL_,
  format: "html",
  allowedHosts: ["bank.example.in"],
  identity: /Test Bank/,
  inwardFeeInr: 0,
  amountTierInr: { min: 0, max: null },
  parse: (t) => {
    const m = t.match(/EUR TT Buy\s+([\d.]+)/);
    return m ? Number(m[1]) : null;
  },
  parseDate: (t) => t.match(/Rates as of (\d{4}-\d{2}-\d{2})/)?.[1] ?? null,
};
const page = (rate: number, date = "2026-12-14", name = "Test Bank Ltd.", extra = "") =>
  `<html><body>${name} Rates as of ${date}. EUR TT Buy ${rate} USD TT Buy 85.00 ${extra}</body></html>`;

let body = page(98.1);
const site = fakeSite({
  [ROBOTS]: notFound,
  [URL_]: () => new Response(body, { status: 200, headers: { "content-type": "text/html" } }),
});

let env: ReturnType<typeof makeContext>;
const count = (table: string) => env.db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get();
const run = (s: RateSource = source) => indianBankJob(s)(env.ctx, env.newRun(s.bankId));
const ecb = (rate = 100) => upsertBenchmark(env.db, { date: "2026-12-11", rate, fetchedAt: "2026-12-14T00:00:00.000Z", runId: null });
const accepted = (rate: number, date: string) =>
  insertBankRate(env.db, { bankId: "testbank", publishedAt: date, fetchedAt: "2026-12-10T00:00:00.000Z", rate, usdRate: null, benchmarkRate: 100, documentSha: null, runId: null });

beforeEach(() => {
  body = page(98.1);
  env = makeContext(site.fetchFn);
});
afterEach(() => env.cleanup());

describe("indianBankJob", () => {
  it("stores an accepted reading with its document, ECB rate and run", async () => {
    ecb();
    const runId = env.newRun("testbank");
    const result = await indianBankJob(source)(env.ctx, runId);
    expect(result).toEqual(expect.objectContaining({ outcome: "ok", httpStatus: 200, documentSha: expect.stringMatching(/^[0-9a-f]{64}$/) }));
    expect(latestBankRate(env.db, "testbank")).toEqual(
      expect.objectContaining({ rate: 98.1, publishedAt: "2026-12-14", benchmarkRate: 100, documentSha: result.documentSha, runId, usdRate: null })
    );
  });

  it("the same rate sheet again is unchanged with no new row", async () => {
    ecb();
    await run();
    body = page(98.1, "2026-12-14", "Test Bank Ltd.", "<!-- new timestamp -->");
    expect((await run()).outcome).toBe("unchanged");
    expect(count("bank_rates")).toBe(1);
  });

  it("no ECB rate yet: sanity_failed, nothing stored or held", async () => {
    expect(await run()).toEqual(expect.objectContaining({ outcome: "sanity_failed", error: "no ECB rate yet" }));
    expect(count("bank_rates")).toBe(0);
    expect(count("held_readings")).toBe(0);
  });

  it("an out-of-range reading is held, not shown", async () => {
    ecb();
    body = page(90);
    expect(await run()).toEqual(expect.objectContaining({ outcome: "sanity_failed", error: expect.stringMatching(/^range:/) }));
    expect(unresolvedHeld(env.db, "testbank")).toHaveLength(1);
    expect(latestBankRate(env.db, "testbank")).toBeUndefined();
  });

  it("two consistent out-of-range sheets are never auto-accepted", async () => {
    ecb();
    body = page(90, "2026-12-14");
    await run();
    body = page(90, "2026-12-15");
    expect((await run()).outcome).toBe("sanity_failed");
    expect(unresolvedHeld(env.db, "testbank")).toHaveLength(2);
    expect(count("bank_rates")).toBe(0);
  });

  it("a held sheet seen again is not held twice and does not count as agreement", async () => {
    ecb();
    accepted(98, "2026-12-10");
    body = page(96, "2026-12-15");
    await run();
    expect(await run()).toEqual(expect.objectContaining({ outcome: "sanity_failed", error: "already held" }));
    expect(unresolvedHeld(env.db, "testbank")).toHaveLength(1);
    expect(latestBankRate(env.db, "testbank")!.rate).toBe(98);
  });

  it("two different sheets that agree on a new markup level are accepted", async () => {
    ecb();
    accepted(98, "2026-12-10");
    body = page(96, "2026-12-15");
    expect((await run()).outcome).toBe("sanity_failed");
    body = page(96.1, "2026-12-16");
    expect((await run()).outcome).toBe("ok");
    expect(latestBankRate(env.db, "testbank")!.rate).toBe(96.1);
    expect(count("bank_rates")).toBe(3);
    expect(env.db.prepare("SELECT DISTINCT resolved FROM held_readings").pluck().all()).toEqual(["accepted_auto"]);
  });

  it("an accepted reading supersedes older held readings", async () => {
    ecb();
    body = page(90, "2026-12-14");
    await run();
    body = page(98.2, "2026-12-15");
    expect((await run()).outcome).toBe("ok");
    expect(unresolvedHeld(env.db, "testbank")).toEqual([]);
    expect(env.db.prepare("SELECT resolved FROM held_readings").pluck().get()).toBe("superseded");
  });

  it("a captcha page is verify_failed and its document is still recorded", async () => {
    ecb();
    body = "<html><body>Please complete the security check</body></html>";
    const result = await run();
    expect(result).toEqual(expect.objectContaining({ outcome: "verify_failed", documentSha: expect.stringMatching(/^[0-9a-f]{64}$/) }));
    expect(count("documents")).toBe(1);
    expect(count("bank_rates")).toBe(0);
  });

  it("a USD-capped source stores the USD rate, and is parse_failed without one", async () => {
    ecb();
    const capped: RateSource = { ...source, maxUsd: 25000, parseUsd: (t) => Number(t.match(/USD TT Buy\s+([\d.]+)/)?.[1]) || null };
    expect((await run(capped)).outcome).toBe("ok");
    expect(latestBankRate(env.db, "testbank")!.usdRate).toBe(85);
    body = page(98.2, "2026-12-15");
    expect(await run({ ...capped, parseUsd: () => null })).toEqual(expect.objectContaining({ outcome: "parse_failed", error: expect.stringMatching(/USD/) }));
  });

  it("a 304 is unchanged and names the copy it confirmed", async () => {
    ecb();
    const first = await run();
    const notModified = fakeSite({ [ROBOTS]: notFound, [URL_]: () => new Response(null, { status: 304 }) });
    env.ctx.fetchFn = notModified.fetchFn;
    expect(await run()).toEqual(expect.objectContaining({ outcome: "unchanged", httpStatus: 304, documentSha: first.documentSha }));
  });

  it("an undated sheet seen at two slots never counts as two sheets agreeing", async () => {
    ecb();
    accepted(98, "2026-12-10");
    const undated: RateSource = { ...source, parseDate: () => null };
    body = page(96, "2026-12-15");
    env.setNow("2026-12-15T04:15:00.000Z");
    expect((await run(undated)).outcome).toBe("sanity_failed");
    env.setNow("2026-12-15T06:00:00.000Z");
    expect((await run(undated)).outcome).toBe("sanity_failed");
    expect(latestBankRate(env.db, "testbank")!.rate).toBe(98);
    expect(env.db.prepare("SELECT COUNT(*) FROM held_readings WHERE resolved IS NOT NULL").pluck().get()).toBe(0);
  });

  it("a sheet kept but never read is read from the stored copy when the bank answers 304", async () => {
    await run(); // no ECB rate yet: kept, not stored or held
    ecb();
    const notModified = fakeSite({ [ROBOTS]: notFound, [URL_]: () => new Response(null, { status: 304 }) });
    env.ctx.fetchFn = notModified.fetchFn;
    expect((await run()).outcome).toBe("ok");
    expect(latestBankRate(env.db, "testbank")!.rate).toBe(98.1);
    expect((await run()).outcome).toBe("unchanged");
  });
});
