import Database from "better-sqlite3";
import { MIGRATIONS, migrate, schemaVersion } from "../../lib/db/migrations";

const now = () => "2026-12-14T00:00:00.000Z";

describe("migrate", () => {
  it("applies version 1 to an empty database and creates every §11 table", () => {
    const db = new Database(":memory:");
    expect(schemaVersion(db)).toBe(0);
    expect(migrate(db, now)).toBe(1);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").pluck().all();
    expect(tables).toEqual(
      expect.arrayContaining([
        "bank_rates", "benchmark_rates", "documents", "download_runs", "held_readings",
        "price_list_versions", "schema_migrations", "worker_heartbeat",
      ])
    );
  });

  it("is a no-op the second time", () => {
    const db = new Database(":memory:");
    migrate(db, now);
    expect(migrate(db, now)).toBe(1);
    expect(db.prepare("SELECT COUNT(*) FROM schema_migrations").pluck().get()).toBe(1);
  });

  it("a failing migration leaves the version unchanged", () => {
    const db = new Database(":memory:");
    migrate(db, now);
    const broken = [...MIGRATIONS, { version: 2, sql: "CREATE TABLE x (a); NOT SQL" }];
    expect(() => migrate(db, now, broken)).toThrow();
    expect(schemaVersion(db)).toBe(1);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'x'").get()).toBeUndefined();
  });

  it("refuses a database newer than this code", () => {
    const db = new Database(":memory:");
    migrate(db, now);
    db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (99, ?)").run(now());
    expect(() => migrate(db, now)).toThrow(/schema version 99 is newer than this code \(1\)/);
  });
});
