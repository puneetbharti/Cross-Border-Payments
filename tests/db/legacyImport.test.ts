import Database from "better-sqlite3";
import fs from "fs";
import os from "os";
import path from "path";
import { openWriter, type Db } from "../../lib/db/connection";
import { importLegacyHistory } from "../../lib/db/legacyImport";
import { latestBankRate, upsertBenchmark } from "../../lib/db/rates";

let tmp: string;
let legacyFile: string;
let db: Db;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "legacy-"));
  legacyFile = path.join(tmp, "cache.sqlite");
  // The old store's schema and keys (lib/rateHistory.ts, removed in plan 4).
  const old = new Database(legacyFile);
  old.exec(`CREATE TABLE bank_rate_history (
    bank_id TEXT NOT NULL, observed_key TEXT NOT NULL, day TEXT NOT NULL, observed_ms INTEGER NOT NULL,
    rate REAL NOT NULL, published_at TEXT, fetched_at TEXT NOT NULL, PRIMARY KEY (bank_id, observed_key))`);
  const add = old.prepare("INSERT INTO bank_rate_history VALUES (?, ?, ?, ?, ?, ?, ?)");
  add.run("hdfc", "2026-12-11T09:00:00+05:30", "2026-12-11", Date.parse("2026-12-11T09:00:00+05:30"), 98.0, "2026-12-11T09:00:00+05:30", "2026-12-11T04:00:00.000Z");
  add.run("icici", "fetched:2026-12-13T05", "2026-12-13", Date.parse("2026-12-13T05:00:00.000Z"), 98.2, null, "2026-12-13T05:00:00.000Z");
  old.close();
  db = openWriter(":memory:");
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("importLegacyHistory", () => {
  it("copies every old bank reading with the ECB rate of the same or nearest earlier day", () => {
    upsertBenchmark(db, { date: "2026-12-11", rate: 100.004, fetchedAt: "2026-12-14T00:00:00.000Z", runId: null });
    expect(importLegacyHistory(db, legacyFile)).toBe(2);
    expect(latestBankRate(db, "icici")).toEqual(
      expect.objectContaining({ publishedKey: "fetched:2026-12-13T05", day: "2026-12-13", rate: 98.2, benchmarkRate: 100.004, documentSha: null, runId: null, usdRate: null })
    );
    expect(latestBankRate(db, "hdfc")).toEqual(
      expect.objectContaining({ publishedKey: "2026-12-11T09:00:00+05:30", day: "2026-12-11", benchmarkRate: 100.004, fetchedAt: "2026-12-11T04:00:00.000Z" })
    );
  });

  it("leaves benchmarkRate null when no earlier ECB rate is stored", () => {
    upsertBenchmark(db, { date: "2026-12-12", rate: 100.1, fetchedAt: "2026-12-14T00:00:00.000Z", runId: null });
    importLegacyHistory(db, legacyFile);
    expect(latestBankRate(db, "hdfc")!.benchmarkRate).toBeNull();
    expect(latestBankRate(db, "icici")!.benchmarkRate).toBe(100.1);
  });

  it("fills in the ECB rate on a later run when the first ran before the ECB backfill", () => {
    expect(importLegacyHistory(db, legacyFile)).toBe(2);
    expect(latestBankRate(db, "hdfc")!.benchmarkRate).toBeNull();
    upsertBenchmark(db, { date: "2026-12-11", rate: 100.004, fetchedAt: "2026-12-14T00:00:00.000Z", runId: null });
    importLegacyHistory(db, legacyFile);
    expect(latestBankRate(db, "hdfc")!.benchmarkRate).toBe(100.004);
    expect(latestBankRate(db, "icici")!.benchmarkRate).toBe(100.004);
  });

  it("running twice adds nothing the second time", () => {
    importLegacyHistory(db, legacyFile);
    expect(importLegacyHistory(db, legacyFile)).toBe(0);
    expect(db.prepare("SELECT COUNT(*) FROM bank_rates").pluck().get()).toBe(2);
  });

  it("a missing file or a file without the old table is a no-op", () => {
    expect(importLegacyHistory(db, path.join(tmp, "nope.sqlite"))).toBe(0);
    const empty = path.join(tmp, "empty.sqlite");
    new Database(empty).close();
    expect(importLegacyHistory(db, empty)).toBe(0);
  });

  it("never writes to the old file", () => {
    // One read-only handle for every look at the file, so each snapshot is
    // of the same file (no check-then-read by path).
    const fd = fs.openSync(legacyFile, "r");
    try {
      const snapshot = () => {
        const { size, mtimeMs } = fs.fstatSync(fd);
        const bytes = Buffer.alloc(size);
        fs.readSync(fd, bytes, 0, size, 0);
        return { bytes, mtimeMs };
      };
      const before = snapshot();
      importLegacyHistory(db, legacyFile);
      const after = snapshot();
      expect(after.bytes.equals(before.bytes)).toBe(true);
      expect(after.mtimeMs).toBe(before.mtimeMs);
    } finally {
      fs.closeSync(fd);
    }
  });
});
