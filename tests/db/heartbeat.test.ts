import { openWriter } from "../../lib/db/connection";
import { heartbeatAgeMs, readHeartbeat, writeHeartbeat } from "../../lib/db/heartbeat";

describe("worker heartbeat", () => {
  it("keeps one row and reports its age", () => {
    const db = openWriter(":memory:");
    expect(heartbeatAgeMs(db, 0)).toBeNull();
    expect(readHeartbeat(db)).toBeUndefined();
    writeHeartbeat(db, "2026-12-14T10:00:00.000Z", "0.1.0");
    writeHeartbeat(db, "2026-12-14T10:01:00.000Z", "0.1.0");
    expect(db.prepare("SELECT COUNT(*) FROM worker_heartbeat").pluck().get()).toBe(1);
    expect(readHeartbeat(db)).toEqual({ at: "2026-12-14T10:01:00.000Z", version: "0.1.0" });
    expect(heartbeatAgeMs(db, Date.parse("2026-12-14T10:03:00.000Z"))).toBe(120_000);
  });
});
