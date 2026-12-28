import { checkRobots, createRobotsCache, isPathAllowed, parseRobots } from "../../lib/fetch/robots";

const TOKEN = "RemitRankBot";

describe("parseRobots / isPathAllowed", () => {
  it("KBC's Disallow: / blocks every path", () => {
    const r = parseRobots("User-agent: *\nDisallow: /", TOKEN);
    expect(isPathAllowed(r, "/ng/PUBLISHED/KBC/PDF/x.pdf")).toBe(false);
  });

  it("longest match wins and Allow wins ties", () => {
    const r = parseRobots(
      "User-agent: *\nDisallow: /dam/\nAllow: /dam/deutschebank/de/shared/pdf/\nDisallow: /same\nAllow: /same",
      TOKEN
    );
    expect(isPathAllowed(r, "/dam/deutschebank/de/shared/pdf/kontakt/x.pdf")).toBe(true);
    expect(isPathAllowed(r, "/dam/other")).toBe(false);
    expect(isPathAllowed(r, "/same/thing")).toBe(true);
  });

  it("wildcards and $ anchor", () => {
    const r = parseRobots("User-agent: *\nDisallow: /*.pdf$", TOKEN); // Bank of Baroda's rule
    expect(isPathAllowed(r, "/x/y.pdf")).toBe(false);
    expect(isPathAllowed(r, "/business-banking/treasury/forex-card-rates")).toBe(true);
    expect(isPathAllowed(r, "/x.pdf?v=1")).toBe(true);
  });

  it("a group naming our product token overrides *", () => {
    const r = parseRobots("User-agent: *\nDisallow: /\n\nUser-agent: remitrankbot\nAllow: /", TOKEN);
    expect(isPathAllowed(r, "/anything")).toBe(true);
  });

  it("parses BOM, CRLF, upper-case directives and comments", () => {
    const r = parseRobots("﻿USER-AGENT: *\r\nDISALLOW: /private # no\r\nAllow: /private/forex\r\n", TOKEN);
    expect(isPathAllowed(r, "/private/forex/rates")).toBe(true);
    expect(isPathAllowed(r, "/private/x")).toBe(false);
  });
});

describe("checkRobots", () => {
  const url = "https://www.indusind.bank.in/in/en/personal/rates.html";
  const base = { allowedHosts: ["www.indusind.bank.in"], userAgent: `${TOKEN}/0.1.0` };

  function counting(respond: () => Response | Promise<Response>) {
    let calls = 0;
    const fetchFn = async () => {
      calls++;
      return respond();
    };
    return { fetchFn, calls: () => calls };
  }

  it("404 and 406 robots responses mean allow all, cached", async () => {
    for (const status of [404, 406]) {
      const f = counting(() => new Response("no", { status }));
      const cache = createRobotsCache();
      const deps = { ...base, cache, nowMs: () => 0, fetchFn: f.fetchFn };
      expect(await checkRobots(url, deps)).toBe("allowed");
      expect(await checkRobots(url, deps)).toBe("allowed");
      expect(f.calls()).toBe(1);
    }
  });

  it("503 or a network error means unreachable, not cached", async () => {
    const down = counting(() => new Response("busy", { status: 503 }));
    const deps = { ...base, cache: createRobotsCache(), nowMs: () => 0, fetchFn: down.fetchFn };
    expect(await checkRobots(url, deps)).toBe("unreachable");
    expect(await checkRobots(url, deps)).toBe("unreachable");
    expect(down.calls()).toBe(2);

    const broken = counting(() => {
      throw new TypeError("fetch failed");
    });
    expect(await checkRobots(url, { ...deps, fetchFn: broken.fetchFn })).toBe("unreachable");
  });

  it("waits as long as it's told for a slow robots.txt (the source's own time limit)", async () => {
    const hang = async (_url: string, init: RequestInit = {}) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    const deps = { ...base, cache: createRobotsCache(), nowMs: () => 0, fetchFn: hang, timeoutMs: 20 };
    const started = Date.now();
    expect(await checkRobots(url, deps)).toBe("unreachable");
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("429 on robots.txt is a rate limit: unreachable, not cached", async () => {
    const limited = counting(() => new Response("slow down", { status: 429 }));
    const deps = { ...base, cache: createRobotsCache(), nowMs: () => 0, fetchFn: limited.fetchFn };
    expect(await checkRobots(url, deps)).toBe("unreachable");
    expect(await checkRobots(url, deps)).toBe("unreachable");
    expect(limited.calls()).toBe(2);
  });

  it("cache expires after 24 hours", async () => {
    let now = 0;
    const f = counting(() => new Response("User-agent: *\nDisallow: /in/"));
    const deps = { ...base, cache: createRobotsCache(), nowMs: () => now, fetchFn: f.fetchFn };
    expect(await checkRobots(url, deps)).toBe("disallowed");
    now = 24 * 3600_000;
    await checkRobots(url, deps);
    expect(f.calls()).toBe(1);
    now = 24 * 3600_000 + 1;
    await checkRobots(url, deps);
    expect(f.calls()).toBe(2);
  });
});
