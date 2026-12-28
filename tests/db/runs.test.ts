import { openWriter, type Db } from "../../lib/db/connection";
import {
  finishRun,
  lastSuccessfulRun,
  latestRunPerSource,
  reclassifyUnreadableRobots,
  recentRuns,
  runsForSlot,
  startRun,
} from "../../lib/db/runs";

const SLOT = "2026-12-14T09:45";
const T0 = "2026-12-14T04:15:00.000Z";
const T1 = "2026-12-14T04:15:20.000Z";
let db: Db;
beforeEach(() => {
  db = openWriter(":memory:");
});

const at = (min: number) => new Date(Date.parse(T0) + min * 60_000).toISOString();

describe("download runs", () => {
  it("records a run from start to finish", () => {
    const id = startRun(db, { sourceId: "pnb", slotKey: SLOT, attempt: 1, startedAt: T0 });
    finishRun(db, id, { finishedAt: T1, outcome: "ok", httpStatus: 200, documentSha: "ab".repeat(32) });
    expect(runsForSlot(db, "pnb", SLOT)).toEqual([
      expect.objectContaining({ id, sourceId: "pnb", attempt: 1, startedAt: T0, finishedAt: T1, outcome: "ok", httpStatus: 200, documentSha: "ab".repeat(32), finalUrl: null, error: null }),
    ]);
  });

  it("an unfinished run has null outcome and finishedAt", () => {
    startRun(db, { sourceId: "pnb", slotKey: SLOT, attempt: 1, startedAt: T0 });
    expect(runsForSlot(db, "pnb", SLOT)[0]).toEqual(expect.objectContaining({ outcome: null, finishedAt: null }));
  });

  it("rejects the same slot attempt twice", () => {
    startRun(db, { sourceId: "pnb", slotKey: SLOT, attempt: 1, startedAt: T0 });
    expect(() => startRun(db, { sourceId: "pnb", slotKey: SLOT, attempt: 1, startedAt: T1 })).toThrow(/UNIQUE/);
  });

  it("runsForSlot lists attempts in order", () => {
    startRun(db, { sourceId: "pnb", slotKey: SLOT, attempt: 2, startedAt: at(15) });
    startRun(db, { sourceId: "pnb", slotKey: SLOT, attempt: 1, startedAt: at(0) });
    expect(runsForSlot(db, "pnb", SLOT).map((r) => r.attempt)).toEqual([1, 2]);
  });

  it("recentRuns is newest first and limited", () => {
    for (let i = 0; i < 3; i++) startRun(db, { sourceId: "pnb", slotKey: `s${i}`, attempt: 1, startedAt: at(i) });
    expect(recentRuns(db, "pnb", 2).map((r) => r.slotKey)).toEqual(["s2", "s1"]);
  });

  it("latestRunPerSource picks each source's newest run", () => {
    startRun(db, { sourceId: "pnb", slotKey: "a", attempt: 1, startedAt: at(0) });
    startRun(db, { sourceId: "pnb", slotKey: "b", attempt: 1, startedAt: at(5) });
    startRun(db, { sourceId: "hdfc", slotKey: "c", attempt: 1, startedAt: at(1) });
    expect(latestRunPerSource(db).map((r) => [r.sourceId, r.slotKey])).toEqual([["hdfc", "c"], ["pnb", "b"]]);
  });

  it("lastSuccessfulRun skips failures and counts unchanged and manual_import", () => {
    const outcomes = ["ok", "unchanged", "timeout"] as const;
    outcomes.forEach((outcome, i) => {
      const id = startRun(db, { sourceId: "pnb", slotKey: `s${i}`, attempt: 1, startedAt: at(i) });
      finishRun(db, id, { finishedAt: at(i), outcome });
    });
    expect(lastSuccessfulRun(db, "pnb")?.outcome).toBe("unchanged");
    const id = startRun(db, { sourceId: "kbc", slotKey: "m", attempt: 1, startedAt: at(9) });
    finishRun(db, id, { finishedAt: at(9), outcome: "manual_import" });
    expect(lastSuccessfulRun(db, "kbc")?.outcome).toBe("manual_import");
    expect(lastSuccessfulRun(db, "sbi")).toBeUndefined();
  });
});

describe("reclassifyUnreadableRobots", () => {
  const blockedBy = (sourceId: string, slotKey: string, error: string) => {
    const id = startRun(db, { sourceId, slotKey, attempt: 1, startedAt: T0 });
    finishRun(db, id, { finishedAt: T1, outcome: "blocked_robots", httpStatus: null, error });
    return id;
  };

  it("turns runs recorded as blocked because robots.txt couldn't be read into retryable failures", () => {
    blockedBy("pnb", "a", "robots_unreachable: robots.txt on pnb.bank.in could not be read");
    blockedBy("bob", "a", "robots_unreachable: robots.txt on bankofbaroda.bank.in could not be read");
    expect(reclassifyUnreadableRobots(db)).toBe(2);
    expect(recentRuns(db, "pnb", 1)[0]).toEqual(expect.objectContaining({ outcome: "http_error", httpStatus: null }));
    expect(recentRuns(db, "bob", 1)[0].outcome).toBe("http_error");
  });

  it("leaves a real robots.txt refusal and other blocks alone", () => {
    blockedBy("kbc", "a", "robots_disallowed: robots.txt on x disallows this path");
    const id = startRun(db, { sourceId: "sbi", slotKey: "a", attempt: 1, startedAt: T0 });
    finishRun(db, id, { finishedAt: T1, outcome: "blocked", httpStatus: 404, error: "http_status (HTTP 404): sbi" });
    expect(reclassifyUnreadableRobots(db)).toBe(0);
    expect(recentRuns(db, "kbc", 1)[0].outcome).toBe("blocked_robots");
    expect(recentRuns(db, "sbi", 1)[0].outcome).toBe("blocked");
  });

  it("is a no-op the second time", () => {
    blockedBy("pnb", "a", "robots_unreachable: robots.txt on pnb.bank.in could not be read");
    expect(reclassifyUnreadableRobots(db)).toBe(1);
    expect(reclassifyUnreadableRobots(db)).toBe(0);
  });
});
