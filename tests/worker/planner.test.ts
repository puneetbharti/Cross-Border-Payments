import type { RunOutcome, RunRow } from "../../lib/db/runs";
import { isRetryableRun, planSource, slotsBetween, type SourceHistory } from "../../worker/planner";
import { buildSchedule, ECB_TIME, INDIAN_TIMES } from "../../worker/schedule";

const schedule = buildSchedule(["hdfc"]);
const hdfc = schedule.find((e) => e.sourceId === "hdfc")!;
const ecb = schedule.find((e) => e.sourceId === "ecb")!;
const ms = (iso: string) => Date.parse(iso);

let nextId = 1;
function run(slotKey: string, attempt: number, startedAt: string, outcome: RunOutcome | null, extra: Partial<RunRow> = {}): RunRow {
  const finishedAt = outcome === null ? null : (extra.finishedAt ?? startedAt);
  return {
    id: nextId++, sourceId: "hdfc", slotKey, attempt, startedAt, finishedAt, outcome,
    httpStatus: null, finalUrl: null, documentSha: null, error: null, ...extra,
  };
}
function history(runs: RunRow[], recentOutcomes: (RunOutcome | null)[] = []): SourceHistory {
  return { runsForSlot: (k) => runs.filter((r) => r.slotKey === k).sort((a, b) => a.attempt - b.attempt), recentOutcomes };
}

describe("timetable", () => {
  it("uses the spec's times", () => {
    expect(INDIAN_TIMES).toEqual(["09:45", "11:30", "14:00", "16:45"]);
    expect(ECB_TIME).toBe("16:30");
    expect(schedule.map((e) => e.sourceId)).toEqual(["hdfc", "ecb"]);
  });

  it("India slots fall at 09:45/11:30/14:00/16:45 IST and skip 2nd Saturdays and Sundays", () => {
    const slots = slotsBetween(hdfc, ms("2026-12-11T00:00:00Z"), ms("2026-12-14T23:59:00Z"));
    expect(slots.map((s) => s.slotKey)).toEqual([
      "2026-12-11T09:45", "2026-12-11T11:30", "2026-12-11T14:00", "2026-12-11T16:45",
      "2026-12-14T09:45", "2026-12-14T11:30", "2026-12-14T14:00", "2026-12-14T16:45",
    ]);
    expect(slots[0].startMs).toBe(ms("2026-12-11T04:15:00Z"));
    expect(slots[7].startMs).toBe(ms("2026-12-14T11:15:00Z"));
  });

  it("the ECB slot follows Berlin daylight saving and skips Easter", () => {
    const march = slotsBetween(ecb, ms("2026-03-27T00:00:00Z"), ms("2026-03-31T00:00:00Z"));
    expect(march).toEqual([
      { slotKey: "2026-03-27T16:30", startMs: ms("2026-03-27T15:30:00Z") },
      { slotKey: "2026-03-30T16:30", startMs: ms("2026-03-30T14:30:00Z") },
    ]);
    const easter = slotsBetween(ecb, ms("2026-04-02T00:00:00Z"), ms("2026-04-08T00:00:00Z"));
    expect(easter.map((s) => s.slotKey)).toEqual(["2026-04-02T16:30", "2026-04-07T16:30"]);
  });
});

describe("planSource", () => {
  it("a slot with no runs is due once its time has come", () => {
    expect(planSource(hdfc, ms("2026-12-14T04:14:00Z"), history([]))).toBeNull();
    expect(planSource(hdfc, ms("2026-12-14T04:16:00Z"), history([]))).toEqual({ slotKey: "2026-12-14T09:45", attempt: 1, firstAttempt: true });
  });

  it("a completed slot is never due again, even after a restart", () => {
    for (const outcome of ["ok", "unchanged", "parse_failed", "verify_failed", "sanity_failed"] as const) {
      const runs = [run("2026-12-14T09:45", 1, "2026-12-14T04:15:10.000Z", outcome)];
      expect([outcome, planSource(hdfc, ms("2026-12-14T05:30:00Z"), history(runs))]).toEqual([outcome, null]);
    }
  });

  it("only the latest missed slot is caught up", () => {
    expect(planSource(hdfc, ms("2026-12-15T06:00:00Z"), history([]))).toEqual({ slotKey: "2026-12-15T11:30", attempt: 1, firstAttempt: true });
  });

  it("retries after 15, 30, 60 minutes and stops after 4 attempts", () => {
    const k = "2026-12-14T14:00";
    const runs = [run(k, 1, "2026-12-14T08:30:00.000Z", "timeout", { finishedAt: "2026-12-14T08:30:30.000Z" })];
    expect(planSource(hdfc, ms("2026-12-14T08:45:00Z"), history(runs))).toBeNull();
    expect(planSource(hdfc, ms("2026-12-14T08:45:30Z"), history(runs))).toEqual({ slotKey: k, attempt: 2, firstAttempt: false });
    runs.push(run(k, 2, "2026-12-14T08:45:30.000Z", "timeout", { finishedAt: "2026-12-14T08:46:00.000Z" }));
    expect(planSource(hdfc, ms("2026-12-14T09:15:59Z"), history(runs))).toBeNull();
    expect(planSource(hdfc, ms("2026-12-14T09:16:00Z"), history(runs))).toEqual({ slotKey: k, attempt: 3, firstAttempt: false });
    runs.push(run(k, 3, "2026-12-14T09:16:00.000Z", "timeout", { finishedAt: "2026-12-14T09:17:00.000Z" }));
    expect(planSource(hdfc, ms("2026-12-14T10:16:59Z"), history(runs))).toBeNull();
    expect(planSource(hdfc, ms("2026-12-14T10:17:00Z"), history(runs))).toEqual({ slotKey: k, attempt: 4, firstAttempt: false });
    runs.push(run(k, 4, "2026-12-14T10:17:00.000Z", "timeout", { finishedAt: "2026-12-14T10:18:00.000Z" }));
    expect(planSource(hdfc, ms("2026-12-14T11:00:00Z"), history(runs))).toBeNull();
  });

  it("does not retry blocked, robots, verification or 4xx http errors", () => {
    const k = "2026-12-14T14:00";
    const later = ms("2026-12-14T10:00:00Z");
    const one = (outcome: RunOutcome, httpStatus: number | null) =>
      planSource(hdfc, later, history([run(k, 1, "2026-12-14T08:30:00.000Z", outcome, { httpStatus })]));
    expect(one("blocked", 404)).toBeNull();
    expect(one("blocked_robots", null)).toBeNull();
    expect(one("http_error", 400)).toBeNull();
    expect(one("http_error", 503)).toEqual({ slotKey: k, attempt: 2, firstAttempt: false });
    expect(one("http_error", 429)).toEqual({ slotKey: k, attempt: 2, firstAttempt: false });
    expect(one("http_error", null)).toEqual({ slotKey: k, attempt: 2, firstAttempt: false });
  });

  it("a run left unfinished by a crash counts as a failed attempt", () => {
    const runs = [run("2026-12-14T09:45", 1, "2026-12-14T04:15:00.000Z", null)];
    expect(isRetryableRun(runs[0])).toBe(true);
    expect(planSource(hdfc, ms("2026-12-14T04:29:59Z"), history(runs))).toBeNull();
    expect(planSource(hdfc, ms("2026-12-14T04:30:00Z"), history(runs))).toEqual({ slotKey: "2026-12-14T09:45", attempt: 2, firstAttempt: false });
  });

  it("retries stop at the next slot", () => {
    const k = "2026-12-14T09:45";
    const runs = [1, 2, 3].map((a) => run(k, a, `2026-12-14T04:${15 + a * 10}:00.000Z`, "timeout"));
    expect(planSource(hdfc, ms("2026-12-14T06:00:00Z"), history(runs))).toEqual({ slotKey: "2026-12-14T11:30", attempt: 1, firstAttempt: true });
  });

  it("after 3 blocks in a row only the first slot of the day runs; a success restores it", () => {
    const runs = [run("2026-12-14T09:45", 1, "2026-12-14T04:15:00.000Z", "blocked", { httpStatus: 404 })];
    const blocked = history(runs, ["blocked", "blocked", "blocked_robots"]);
    expect(planSource(hdfc, ms("2026-12-14T06:01:00Z"), blocked)).toBeNull();
    expect(planSource(hdfc, ms("2026-12-15T04:16:00Z"), blocked)).toEqual({ slotKey: "2026-12-15T09:45", attempt: 1, firstAttempt: true });
    expect(planSource(hdfc, ms("2026-12-14T06:01:00Z"), history(runs, ["ok", "blocked", "blocked"]))).toEqual({
      slotKey: "2026-12-14T11:30", attempt: 1, firstAttempt: true,
    });
    expect(planSource(hdfc, ms("2026-12-14T06:01:00Z"), history(runs, ["blocked", "blocked"]))).toEqual({
      slotKey: "2026-12-14T11:30", attempt: 1, firstAttempt: true,
    });
  });
});
