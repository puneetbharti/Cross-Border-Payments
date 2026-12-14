// Shared fakes for worker tests: a fake website, a job context on an
// in-memory database and a temporary data folder.

import fs from "fs";
import os from "os";
import path from "path";
import { openWriter, type Db } from "../../lib/db/connection";
import { startRun } from "../../lib/db/runs";
import { createRobotsCache } from "../../lib/fetch/robots";
import type { JobContext } from "../../worker/jobContext";

export type Route = (init: RequestInit) => Response;

export function fakeSite(routes: Record<string, Route>) {
  const requests: { url: string; headers: Headers }[] = [];
  const fetchFn = async (url: string, init: RequestInit = {}) => {
    requests.push({ url, headers: new Headers(init.headers) });
    const route = routes[url];
    if (!route) throw new Error(`unexpected request to ${url}`);
    return route(init);
  };
  return { fetchFn, requests, routes };
}

export const notFound: Route = () => new Response("no robots", { status: 404 });

export function makeContext(fetchFn: JobContext["fetchFn"], over: Partial<JobContext> = {}) {
  const db: Db = openWriter(":memory:");
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "worker-"));
  let now = Date.parse("2026-12-14T15:30:00.000Z");
  const logs: Record<string, unknown>[] = [];
  const ctx: JobContext = {
    db,
    dataDir,
    userAgent: "EurInrRateCollector/0.1.0",
    robots: createRobotsCache(),
    nowMs: () => now,
    fetchFn,
    extractText: async () => {
      throw new Error("no PDFs in this test");
    },
    log: (e) => logs.push(e),
    ...over,
  };
  let slot = 0;
  const newRun = (sourceId: string) =>
    startRun(db, { sourceId, slotKey: `t${slot++}`, attempt: 1, startedAt: new Date(now).toISOString() });
  const cleanup = () => fs.rmSync(dataDir, { recursive: true, force: true });
  const setNow = (iso: string) => {
    now = Date.parse(iso);
  };
  return { ctx, db, dataDir, logs, newRun, cleanup, setNow };
}
