import { recentRuns, runsForSlot } from "../../lib/db/runs";
import type { Job, JobResult } from "../../worker/jobContext";
import { createRunner } from "../../worker/runner";
import { buildSchedule } from "../../worker/schedule";
import { makeContext } from "./helpers";

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};

// A job that waits until the test lets it finish.
function gate(result: JobResult = { outcome: "ok" }) {
  let open!: () => void;
  const opened = new Promise<void>((r) => (open = r));
  let calls = 0;
  const job: Job = async () => {
    calls++;
    await opened;
    return result;
  };
  return { job, open, calls: () => calls };
}

let env: ReturnType<typeof makeContext>;
beforeEach(() => {
  env = makeContext(undefined);
  env.setNow("2026-12-14T04:16:00.000Z"); // 09:46 IST, Monday
});
afterEach(() => env.cleanup());

function runnerWith(jobs: Record<string, { job: Job; host: string }>) {
  const delays: number[] = [];
  const runner = createRunner({
    db: env.db,
    jobs: new Map(Object.entries(jobs)),
    schedule: buildSchedule(Object.keys(jobs)),
    ctx: env.ctx,
    random: () => 0.5,
    sleep: async (ms) => {
      delays.push(ms);
    },
  });
  return { runner, delays };
}

describe("runner", () => {
  it("runs a due slot once, records start and finish, and waits the random delay first", async () => {
    const g = gate();
    const { runner, delays } = runnerWith({ hdfc: { job: g.job, host: "www.hdfc.bank.in" } });
    await runner.tick();
    await flush();
    expect(delays).toEqual([15500]);
    expect(g.calls()).toBe(1);
    await runner.tick(); // still running: not started again
    g.open();
    await runner.idle();
    await runner.tick(); // completed: not due again
    await runner.idle();
    expect(g.calls()).toBe(1);
    expect(runsForSlot(env.db, "hdfc", "2026-12-14T09:45")).toEqual([
      expect.objectContaining({ attempt: 1, outcome: "ok", finishedAt: "2026-12-14T04:16:00.000Z" }),
    ]);
  });

  it("never runs two jobs for the same host at once, and at most 4 overall", async () => {
    const gates = Object.fromEntries(["a", "b", "c", "d", "e", "f"].map((id) => [id, gate()]));
    const { runner } = runnerWith({
      a: { job: gates.a.job, host: "h1" },
      b: { job: gates.b.job, host: "h1" },
      c: { job: gates.c.job, host: "h2" },
      d: { job: gates.d.job, host: "h3" },
      e: { job: gates.e.job, host: "h4" },
      f: { job: gates.f.job, host: "h5" },
    });
    await runner.tick();
    await flush();
    const started = () => Object.keys(gates).filter((id) => gates[id].calls() > 0);
    expect(started()).toEqual(["a", "c", "d", "e"]);
    gates.a.open();
    await flush();
    await runner.tick();
    await flush();
    expect(started()).toEqual(["a", "b", "c", "d", "e"]);
    Object.values(gates).forEach((g) => g.open());
    await runner.idle();
    await runner.tick();
    await flush();
    Object.values(gates).forEach((g) => g.open());
    await runner.idle();
    expect(started()).toEqual(["a", "b", "c", "d", "e", "f"]);
  });

  it("a job that throws is recorded, and the runner keeps going", async () => {
    const boom: Job = async () => {
      throw new Error("boom");
    };
    const { runner } = runnerWith({ hdfc: { job: boom, host: "h1" } });
    await runner.tick();
    await runner.idle();
    expect(recentRuns(env.db, "hdfc", 1)[0]).toEqual(expect.objectContaining({ outcome: "parse_failed", error: "boom" }));
  });

  it("runNow runs immediately under a manual slot key", async () => {
    const { runner, delays } = runnerWith({ hdfc: { job: async () => ({ outcome: "unchanged", httpStatus: 304 }), host: "h1" } });
    expect(await runner.runNow("hdfc")).toEqual({ outcome: "unchanged", httpStatus: 304 });
    expect(delays).toEqual([]);
    expect(recentRuns(env.db, "hdfc", 1)[0]).toEqual(
      expect.objectContaining({ slotKey: "manual:2026-12-14T04:16:00.000Z", outcome: "unchanged", httpStatus: 304 })
    );
    await expect(runner.runNow("nope")).rejects.toThrow(/unknown source/);
  });

  it("stop() skips jobs still in their random delay and plans nothing new", async () => {
    const g = gate();
    let wake!: () => void;
    const runner = createRunner({
      db: env.db,
      jobs: new Map([["hdfc", { job: g.job, host: "h1" }]]),
      schedule: buildSchedule(["hdfc"]),
      ctx: env.ctx,
      random: () => 0.5,
      sleep: () => new Promise<void>((r) => (wake = r)),
    });
    await runner.tick();
    await flush();
    runner.stop();
    wake();
    await runner.idle();
    expect(g.calls()).toBe(0);
    expect(recentRuns(env.db, "hdfc", 1)[0].outcome).toBeNull(); // left unfinished: retried after restart
    await runner.tick();
    await flush();
    expect(g.calls()).toBe(0);
  });
});
