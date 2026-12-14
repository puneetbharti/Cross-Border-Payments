import { latestBenchmark, benchmarkCount } from "../../lib/db/rates";
import { getDocument } from "../../lib/db/documents";
import { ECB_DAILY, ECB_HIST_90D } from "../../lib/sources/benchmark";
import { ecbJob } from "../../worker/jobs/ecbBenchmark";
import { ECB_FIXTURE } from "../sources/ecbFixture";
import { fakeSite, makeContext, notFound } from "./helpers";

const ROBOTS = "https://www.ecb.europa.eu/robots.txt";
const xml = (body: string, headers: Record<string, string> = {}) => () =>
  new Response(body, { status: 200, headers: { "content-type": "text/xml", ...headers } });

let env: ReturnType<typeof makeContext>;
afterEach(() => env?.cleanup());

describe("ecbJob", () => {
  it("stores new ECB rates and the document, then reports unchanged for the same file", async () => {
    const site = fakeSite({ [ROBOTS]: notFound, [ECB_HIST_90D.url]: xml(ECB_FIXTURE) });
    env = makeContext(site.fetchFn);
    const runId = env.newRun("ecb");
    const first = await ecbJob(ECB_HIST_90D)(env.ctx, runId);
    expect(first).toEqual(expect.objectContaining({ outcome: "ok", httpStatus: 200, documentSha: expect.stringMatching(/^[0-9a-f]{64}$/) }));
    expect(latestBenchmark(env.db)).toEqual(expect.objectContaining({ date: "2026-12-11", rate: 100.004, runId }));
    expect(benchmarkCount(env.db)).toBe(2);
    expect(getDocument(env.db, first.documentSha!)).toEqual(expect.objectContaining({ sourceId: "ecb", url: ECB_HIST_90D.url }));

    const again = await ecbJob(ECB_HIST_90D)(env.ctx, env.newRun("ecb"));
    expect(again).toEqual(expect.objectContaining({ outcome: "unchanged", documentSha: first.documentSha }));
    expect(latestBenchmark(env.db)!.runId).toBe(runId);
  });

  it("sends If-None-Match from the last copy and maps 304 to unchanged with that copy's sha", async () => {
    const site = fakeSite({
      [ROBOTS]: notFound,
      [ECB_HIST_90D.url]: (init) =>
        new Headers(init.headers).get("if-none-match") === '"v1"'
          ? new Response(null, { status: 304 })
          : new Response(ECB_FIXTURE, { status: 200, headers: { "content-type": "text/xml", etag: '"v1"' } }),
    });
    env = makeContext(site.fetchFn);
    const first = await ecbJob(ECB_HIST_90D)(env.ctx, env.newRun("ecb"));
    const second = await ecbJob(ECB_HIST_90D)(env.ctx, env.newRun("ecb"));
    expect(second).toEqual(expect.objectContaining({ outcome: "unchanged", httpStatus: 304, documentSha: first.documentSha }));
  });

  it("a page without 'European Central Bank' is verify_failed and stores no rate", async () => {
    const site = fakeSite({ [ROBOTS]: notFound, [ECB_HIST_90D.url]: xml(ECB_FIXTURE.replace("European Central Bank", "Someone Else")) });
    env = makeContext(site.fetchFn);
    const result = await ecbJob(ECB_HIST_90D)(env.ctx, env.newRun("ecb"));
    expect(result).toEqual(expect.objectContaining({ outcome: "verify_failed", error: expect.stringMatching(/identity_missing/) }));
    expect(benchmarkCount(env.db)).toBe(0);
  });

  it("an off-domain redirect is blocked before anything is stored", async () => {
    const site = fakeSite({
      [ROBOTS]: notFound,
      [ECB_HIST_90D.url]: () => new Response(null, { status: 302, headers: { location: "https://evil.example/x.xml" } }),
    });
    env = makeContext(site.fetchFn);
    const result = await ecbJob(ECB_HIST_90D)(env.ctx, env.newRun("ecb"));
    expect(result.outcome).toBe("verify_failed");
    expect(site.requests.map((r) => r.url)).not.toContain("https://evil.example/x.xml");
    expect(env.db.prepare("SELECT COUNT(*) FROM documents").pluck().get()).toBe(0);
  });

  it("the daily file never sends the 90-day file's conditional headers", async () => {
    const site = fakeSite({
      [ROBOTS]: notFound,
      [ECB_HIST_90D.url]: xml(ECB_FIXTURE, { etag: '"hist"', "last-modified": "Fri, 11 Dec 2026 15:00:00 GMT" }),
      [ECB_DAILY.url]: xml(ECB_FIXTURE.replace("99.95", "99.96")),
    });
    env = makeContext(site.fetchFn);
    await ecbJob(ECB_HIST_90D)(env.ctx, env.newRun("ecb"));
    const daily = await ecbJob(ECB_DAILY)(env.ctx, env.newRun("ecb"));
    const sent = site.requests.find((r) => r.url === ECB_DAILY.url)!.headers;
    expect(sent.get("if-none-match")).toBeNull();
    expect(sent.get("if-modified-since")).toBeNull();
    expect(daily.outcome).toBe("ok");
  });
});
