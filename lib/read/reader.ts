// The website's one read-only connection to rates.sqlite. Until the worker
// has created the file (or migrated it), there is nothing to read and
// callers get null ("collecting"); each request tries again.
//
// The handle is kept between requests, but checked on each use: if the file
// was replaced (restored, moved into place) or newer code migrated it, the
// handle is dropped and reopened. Any error opening or reading counts as
// "nothing to read" rather than a server error.

import fs from "fs";
import { openReader, ratesDbPath, SCHEMA_VERSION, type Db } from "../db/connection";
import { schemaVersion } from "../db/migrations";

export interface ReaderCache {
  get(): Db | null;
  read<T>(fn: (db: Db | null) => T): T;
  close(): void;
}

export function readerCache(dbPath: string): ReaderCache {
  let db: Db | null = null;
  let ino: number | null = null;

  const close = () => {
    try {
      db?.close();
    } catch {
      // already unusable
    }
    db = null;
    ino = null;
  };

  const stillValid = (): boolean => {
    try {
      return fs.statSync(dbPath).ino === ino && schemaVersion(db!) === SCHEMA_VERSION;
    } catch {
      return false;
    }
  };

  const get = (): Db | null => {
    if (db && !stillValid()) close();
    if (db) return db;
    try {
      db = openReader(dbPath);
      ino = db ? fs.statSync(dbPath).ino : null;
    } catch (err) {
      console.error(`rates database could not be opened: ${(err as Error).message}`);
      close();
    }
    return db;
  };

  const read = <T>(fn: (d: Db | null) => T): T => {
    const d = get();
    if (!d) return fn(null);
    try {
      return fn(d);
    } catch (err) {
      console.error(`rates database could not be read: ${(err as Error).message}`);
      close();
      return fn(null);
    }
  };

  return { get, read, close };
}

let shared: ReaderCache | null = null;

// The process-wide reader for DATA_DIR/rates.sqlite.
export function sharedReader(): ReaderCache {
  if (!shared) shared = readerCache(ratesDbPath());
  return shared;
}
