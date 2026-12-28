import { downloadSource } from "../../lib/fetch/download";
import type { DownloadDeps, DownloadSpec } from "../../lib/fetch/download";
import { SourceFetchError, isRetryable, outcomeFor } from "../../lib/fetch/errors";
import { createRobotsCache } from "../../lib/fetch/robots";
import { sha256Hex } from "../../lib/fetch/verify";

const PDF = new TextEncoder().encode("%PDF-1.7 Punjab National Bank card rates");
const spec: DownloadSpec = { url: "https://pnb.bank.in/rates.pdf", format: "pdf", allowedHosts: ["pnb.bank.in"] };

function site(routes: Record<string, (init: RequestInit) => Response>) {
  const requested: string[] = [];
  const fetchFn = async (url: string, init: RequestInit = {}) => {
    requested.push(url);
    const route = routes[url];
    if (!route) throw new Error(`unexpected request to ${url}`);
    return route(init);
  };
  return { fetchFn, requested };
}

const deps = (fetchFn: DownloadDeps["fetchFn"], extra: Partial<DownloadDeps> = {}): DownloadDeps => ({
  userAgent: "RemitRankBot/0.1.0",
  robots: createRobotsCache(),
  nowMs: () => 0,
  fetchFn,
  ...extra,
});

async function kindOf(p: Promise<unknown>): Promise<SourceFetchError> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(SourceFetchError);
    return err as SourceFetchError;
  }
  throw new Error("expected a rejection");
}

describe("downloadSource", () => {
  it("downloads, checks and fingerprints an allowed PDF", async () => {
    const { fetchFn } = site({
      "https://pnb.bank.in/robots.txt": () => new Response("not here", { status: 404 }),
      "https://pnb.bank.in/rates.pdf": () => new Response(PDF, { headers: { "content-type": "application/pdf" } }),
    });
    const doc = await downloadSource(spec, deps(fetchFn));
    expect(doc.sha256).toBe(sha256Hex(PDF));
    expect(doc.hasSignature).toBe(false);
    expect(doc.finalUrl).toBe("https://pnb.bank.in/rates.pdf");
  });

  it("refuses a source whose own URL is off the allow-list, without any request", async () => {
    const { fetchFn, requested } = site({});
    const err = await kindOf(downloadSource({ ...spec, allowedHosts: ["www.pnbindia.in"] }, deps(fetchFn)));
    expect(err.kind).toBe("host_not_allowed");
    expect(requested).toEqual([]);
  });

  it("refuses a path robots.txt disallows (KBC)", async () => {
    const kbc: DownloadSpec = {
      url: "https://multimediafiles.kbcgroup.eu/ng/PUBLISHED/KBC/PDF/TARIEVEN/x.pdf",
      format: "pdf",
      allowedHosts: ["multimediafiles.kbcgroup.eu"],
    };
    const { fetchFn, requested } = site({
      "https://multimediafiles.kbcgroup.eu/robots.txt": () => new Response("User-agent: *\nDisallow: /"),
    });
    expect((await kindOf(downloadSource(kbc, deps(fetchFn)))).kind).toBe("robots_disallowed");
    expect(requested).toEqual(["https://multimediafiles.kbcgroup.eu/robots.txt"]);
  });

  it("treats an unreachable robots.txt as not now", async () => {
    const { fetchFn } = site({ "https://pnb.bank.in/robots.txt": () => new Response("busy", { status: 503 }) });
    const err = await kindOf(downloadSource(spec, deps(fetchFn)));
    expect(err.kind).toBe("robots_unreachable");
    expect(isRetryable(err)).toBe(true);
  });

  it("an unreachable robots.txt is a failed request to retry, not a block", async () => {
    const { fetchFn } = site({ "https://pnb.bank.in/robots.txt": () => new Response("busy", { status: 503 }) });
    const err = await kindOf(downloadSource(spec, deps(fetchFn)));
    expect(outcomeFor(err)).toBe("http_error");
    expect(err.httpStatus).toBeUndefined();
  });

  it("a robots.txt that disallows the path is still a block", async () => {
    const { fetchFn } = site({ "https://pnb.bank.in/robots.txt": () => new Response("User-agent: *\nDisallow: /") });
    expect(outcomeFor(await kindOf(downloadSource(spec, deps(fetchFn))))).toBe("blocked_robots");
  });

  it("gives robots.txt the source's own time limit", async () => {
    const hang = async (url: string, init: RequestInit = {}) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    const started = Date.now();
    const err = await kindOf(downloadSource({ ...spec, fetchTimeoutMs: 20 }, deps(hang)));
    expect(err.kind).toBe("robots_unreachable");
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("passes conditional headers through and returns notModified on 304", async () => {
    let sentEtag: string | null = null;
    const { fetchFn } = site({
      "https://pnb.bank.in/robots.txt": () => new Response("", { status: 404 }),
      "https://pnb.bank.in/rates.pdf": (init) => {
        sentEtag = new Headers(init.headers).get("if-none-match");
        return new Response(null, { status: 304 });
      },
    });
    const doc = await downloadSource(spec, deps(fetchFn, { conditional: { etag: '"v7"' } }));
    expect(sentEtag).toBe('"v7"');
    expect(doc.notModified).toBe(true);
    expect(doc.sha256).toBe("");
  });

  it("rejects an HTML error page in place of a PDF", async () => {
    const { fetchFn } = site({
      "https://pnb.bank.in/robots.txt": () => new Response("", { status: 404 }),
      "https://pnb.bank.in/rates.pdf": () =>
        new Response("<!DOCTYPE html><html>Error</html>", { headers: { "content-type": "text/html" } }),
    });
    expect((await kindOf(downloadSource(spec, deps(fetchFn)))).kind).toBe("wrong_file_type");
  });
});
