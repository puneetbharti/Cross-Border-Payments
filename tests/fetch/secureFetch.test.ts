import { SourceFetchError, isRetryable, outcomeFor } from "../../lib/fetch/errors";
import { buildUserAgent, secureFetch } from "../../lib/fetch/secureFetch";
import type { SecureFetchOptions } from "../../lib/fetch/secureFetch";

type Route = (init: RequestInit) => Response | Promise<Response>;

// A fake fetch serving responses from a per-URL table, recording each call.
function fakeFetch(routes: Record<string, Route>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    const route = routes[url];
    if (!route) throw new Error(`unexpected request to ${url}`);
    return route(init);
  };
  return { fn, calls };
}

const redirect = (location: string, status = 302) => () =>
  new Response(null, { status, headers: { location } });

const opts = (fetchFn: SecureFetchOptions["fetchFn"], extra: Partial<SecureFetchOptions> = {}): SecureFetchOptions => ({
  allowedHosts: ["pnb.bank.in"],
  maxBytes: 1024,
  timeoutMs: 1000,
  userAgent: "EurInrRateCollector/0.1.0",
  fetchFn,
  ...extra,
});

async function rejection(p: Promise<unknown>): Promise<SourceFetchError> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(SourceFetchError);
    return err as SourceFetchError;
  }
  throw new Error("expected a rejection");
}

describe("secureFetch", () => {
  it("returns bytes, final URL and headers for a 200 on an allowed host", async () => {
    const { fn } = fakeFetch({
      "https://pnb.bank.in/a": () =>
        new Response("%PDF-1.7 hello", {
          headers: {
            "content-type": "application/pdf",
            etag: '"v1"',
            "last-modified": "Fri, 11 Dec 2026 10:00:00 GMT",
            date: "Mon, 14 Dec 2026 09:00:00 GMT",
          },
        }),
    });
    const r = await secureFetch("https://pnb.bank.in/a", opts(fn));
    expect(new TextDecoder().decode(r.bytes)).toBe("%PDF-1.7 hello");
    expect(r).toMatchObject({
      notModified: false,
      httpStatus: 200,
      finalUrl: "https://pnb.bank.in/a",
      contentType: "application/pdf",
      etag: '"v1"',
      lastModified: "Fri, 11 Dec 2026 10:00:00 GMT",
      serverDate: "Mon, 14 Dec 2026 09:00:00 GMT",
    });
  });

  it("sends the User-Agent and conditional headers, and uses redirect: manual", async () => {
    const { fn, calls } = fakeFetch({ "https://pnb.bank.in/a": () => new Response("ok") });
    await secureFetch(
      "https://pnb.bank.in/a",
      opts(fn, { conditional: { etag: '"v1"', lastModified: "Fri, 11 Dec 2026 10:00:00 GMT" } })
    );
    const headers = new Headers(calls[0].init.headers);
    expect(headers.get("user-agent")).toBe("EurInrRateCollector/0.1.0");
    expect(headers.get("if-none-match")).toBe('"v1"');
    expect(headers.get("if-modified-since")).toBe("Fri, 11 Dec 2026 10:00:00 GMT");
    expect(calls[0].init.redirect).toBe("manual");
  });

  it("maps 304 to notModified with empty bytes", async () => {
    const { fn } = fakeFetch({ "https://pnb.bank.in/a": () => new Response(null, { status: 304 }) });
    const r = await secureFetch("https://pnb.bank.in/a", opts(fn));
    expect(r.notModified).toBe(true);
    expect(r.httpStatus).toBe(304);
    expect(r.bytes.byteLength).toBe(0);
  });

  it("follows a relative redirect on the same host", async () => {
    const { fn } = fakeFetch({
      "https://pnb.bank.in/a": redirect("/b"),
      "https://pnb.bank.in/b": () => new Response("ok"),
    });
    const r = await secureFetch("https://pnb.bank.in/a", opts(fn));
    expect(r.finalUrl).toBe("https://pnb.bank.in/b");
  });

  it("rejects a redirect to a look-alike host", async () => {
    for (const target of ["https://pnb.bank.in.evil.example/x", "https://evilpnb.bank.in/x"]) {
      const { fn, calls } = fakeFetch({ "https://pnb.bank.in/a": redirect(target) });
      const err = await rejection(secureFetch("https://pnb.bank.in/a", opts(fn)));
      expect(err.kind).toBe("host_not_allowed");
      expect(calls).toHaveLength(1); // never requested the look-alike
    }
  });

  it("rejects a protocol-relative redirect to another host", async () => {
    const { fn } = fakeFetch({ "https://pnb.bank.in/a": redirect("//other.example/x") });
    const err = await rejection(secureFetch("https://pnb.bank.in/a", opts(fn)));
    expect(err.kind).toBe("host_not_allowed");
  });

  it("rejects an http:// start URL and an https→http redirect", async () => {
    const { fn: plain } = fakeFetch({});
    expect((await rejection(secureFetch("http://pnb.bank.in/a", opts(plain)))).kind).toBe("insecure_scheme");

    const { fn } = fakeFetch({ "https://pnb.bank.in/a": redirect("http://pnb.bank.in/a") });
    expect((await rejection(secureFetch("https://pnb.bank.in/a", opts(fn)))).kind).toBe("insecure_scheme");
  });

  it("rejects a sixth redirect", async () => {
    const routes: Record<string, Route> = {};
    for (let i = 0; i < 6; i++) routes[`https://pnb.bank.in/${i}`] = redirect(`/${i + 1}`);
    routes["https://pnb.bank.in/5"] = () => new Response("ok"); // reached after 5 redirects
    const five = fakeFetch(routes);
    expect((await secureFetch("https://pnb.bank.in/0", opts(five.fn))).finalUrl).toBe("https://pnb.bank.in/5");

    routes["https://pnb.bank.in/5"] = redirect("/6");
    routes["https://pnb.bank.in/6"] = () => new Response("ok");
    const six = fakeFetch(routes);
    expect((await rejection(secureFetch("https://pnb.bank.in/0", opts(six.fn)))).kind).toBe("too_many_redirects");
  });

  it("rejects a body over the cap even without Content-Length", async () => {
    const stream = (n: number) =>
      new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new Uint8Array(n - 1));
          c.enqueue(new Uint8Array(1));
          c.close();
        },
      });
    const noLength = fakeFetch({ "https://pnb.bank.in/a": () => new Response(stream(1025)) });
    expect((await rejection(secureFetch("https://pnb.bank.in/a", opts(noLength.fn)))).kind).toBe("too_large");

    const lying = fakeFetch({
      "https://pnb.bank.in/a": () => new Response(stream(1025), { headers: { "content-length": "10" } }),
    });
    expect((await rejection(secureFetch("https://pnb.bank.in/a", opts(lying.fn)))).kind).toBe("too_large");
  });

  it("rejects non-2xx with http_status and the status code", async () => {
    const { fn } = fakeFetch({
      "https://pnb.bank.in/404": () => new Response("gone", { status: 404 }),
      "https://pnb.bank.in/503": () => new Response("busy", { status: 503 }),
    });
    const e404 = await rejection(secureFetch("https://pnb.bank.in/404", opts(fn)));
    expect(e404.kind).toBe("http_status");
    expect(e404.httpStatus).toBe(404);
    expect(e404.message).toMatch(/^http_status \(HTTP 404\): /);
    expect(outcomeFor(e404)).toBe("blocked");
    expect(isRetryable(e404)).toBe(false);

    const e503 = await rejection(secureFetch("https://pnb.bank.in/503", opts(fn)));
    expect(outcomeFor(e503)).toBe("http_error");
    expect(isRetryable(e503)).toBe(true);
  });

  it("maps an aborted fetch to timeout", async () => {
    const hang = async (_url: string, init: RequestInit = {}) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    const err = await rejection(secureFetch("https://pnb.bank.in/a", opts(hang, { timeoutMs: 10 })));
    expect(err.kind).toBe("timeout");
    expect(outcomeFor(err)).toBe("timeout");
    expect(isRetryable(err)).toBe(true);
  });

  it("maps a thrown network error to network", async () => {
    const broken = async () => {
      throw new TypeError("fetch failed");
    };
    const err = await rejection(secureFetch("https://pnb.bank.in/a", opts(broken)));
    expect(err.kind).toBe("network");
    expect(outcomeFor(err)).toBe("http_error");
  });

  it("buildUserAgent includes the contact URL only when set", () => {
    expect(buildUserAgent("https://example.org/about")).toBe("EurInrRateCollector/0.1.0 (+https://example.org/about)");
    expect(buildUserAgent("")).toBe("EurInrRateCollector/0.1.0");
    expect(buildUserAgent(undefined)).toBe("EurInrRateCollector/0.1.0");
  });
});
