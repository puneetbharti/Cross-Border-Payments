import Database from "better-sqlite3";
import fs from "fs";
import os from "os";
import path from "path";
import { SCHEMA_VERSION, dataDir, openReader, openWriter, ratesDbPath } from "../../lib/db/connection";
import { schemaVersion } from "../../lib/db/migrations";

let tmp: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rates-"));
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("connections", () => {
  it("dataDir defaults to ./data and honours DATA_DIR", () => {
    expect(dataDir({})).toBe(path.resolve("data"));
    expect(dataDir({ DATA_DIR: "/srv/x" })).toBe("/srv/x");
    expect(ratesDbPath("/srv/x")).toBe("/srv/x/rates.sqlite");
  });

  it("openWriter creates the folder, migrates and uses WAL", () => {
    const db = openWriter(path.join(tmp, "nested", "rates.sqlite"));
    expect(db.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    db.close();
  });

  it("openReader returns null when the file is missing and does not create it", () => {
    const file = path.join(tmp, "rates.sqlite");
    expect(openReader(file)).toBeNull();
    expect(fs.existsSync(file)).toBe(false);
  });

  it("openReader returns null for a database at an older schema version", () => {
    const file = path.join(tmp, "rates.sqlite");
    new Database(file).close();
    expect(openReader(file)).toBeNull();
  });

  it("openReader returns null for a database written by newer code", () => {
    const file = path.join(tmp, "rates.sqlite");
    const writer = openWriter(file);
    writer.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(SCHEMA_VERSION + 1, "2026-12-14T00:00:00.000Z");
    writer.close();
    expect(openReader(file)).toBeNull();
  });

  it("the reader sees committed writes and cannot write", () => {
    const file = path.join(tmp, "rates.sqlite");
    const writer = openWriter(file);
    writer.prepare("INSERT INTO worker_heartbeat (id, at, version) VALUES (1, ?, ?)").run("2026-12-14T10:00:00.000Z", "0.1.0");
    const reader = openReader(file)!;
    expect(reader.prepare("SELECT version FROM worker_heartbeat").pluck().get()).toBe("0.1.0");
    expect(() => reader.prepare("DELETE FROM worker_heartbeat").run()).toThrow(/readonly/i);
    reader.close();
    writer.close();
  });
});
