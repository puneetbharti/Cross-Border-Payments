import fs from "fs";
import os from "os";
import path from "path";
import { openWriter } from "../../lib/db/connection";
import { readerCache, type ReaderCache } from "../../lib/read/reader";

let dir: string;
let dbPath: string;
let cache: ReaderCache;
const errors = jest.spyOn(console, "error").mockImplementation(() => {});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "reader-"));
  dbPath = path.join(dir, "rates.sqlite");
  cache = readerCache(dbPath);
  errors.mockClear();
});
afterEach(() => {
  cache.close();
  fs.chmodSync(dir, 0o755);
  fs.rmSync(dir, { recursive: true, force: true });
});

const writeDb = (rows: number) => {
  const w = openWriter(dbPath);
  for (let i = 0; i < rows; i++) w.prepare("INSERT INTO benchmark_rates (date, rate, fetched_at) VALUES (?, 100, 'x')").run(`2026-12-${String(i + 1).padStart(2, "0")}`);
  w.close();
};
const count = () => (cache.get()?.prepare("SELECT COUNT(*) AS n FROM benchmark_rates").get() as { n: number } | undefined)?.n ?? null;

describe("readerCache", () => {
  it("is null until the worker has created the database", () => {
    expect(cache.get()).toBeNull();
    writeDb(1);
    expect(count()).toBe(1);
  });

  it("reopens when the database file is replaced", () => {
    writeDb(1);
    expect(count()).toBe(1);
    fs.renameSync(dbPath, path.join(dir, "old.sqlite"));
    writeDb(3);
    expect(count()).toBe(3);
  });

  it("answers null (collecting) once newer code has migrated the open database", () => {
    writeDb(1);
    expect(count()).toBe(1);
    const w = openWriter(dbPath);
    w.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (2, 'x')").run();
    w.close();
    expect(cache.get()).toBeNull();
  });

  it("answers null instead of throwing when the database cannot be opened", () => {
    writeDb(1);
    fs.chmodSync(dir, 0o555); // WAL files gone and the directory not writable
    expect(cache.get()).toBeNull();
    expect(errors).toHaveBeenCalled();
  });

  it("read() falls back to null and drops the handle when a query throws", () => {
    writeDb(1);
    const seen: (string | null)[] = [];
    const out = cache.read((db) => {
      seen.push(db ? "db" : null);
      if (db) throw new Error("SQLITE_CORRUPT");
      return "collecting";
    });
    expect(out).toBe("collecting");
    expect(seen).toEqual(["db", null]);
    expect(count()).toBe(1);
  });
});
