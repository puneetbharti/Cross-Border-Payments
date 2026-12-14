// Opening rates.sqlite. The worker is the only writer (openWriter migrates);
// the website opens it read-only and never changes it (openReader).

import Database from "better-sqlite3";
import fs from "fs";
import path from "path";
import { migrate, schemaVersion } from "./migrations";

export type Db = Database.Database;

export const SCHEMA_VERSION = 1;

export function dataDir(env: Record<string, string | undefined> = process.env): string {
  // A runtime setting, not a source path: keep bundlers from tracing it.
  return path.resolve(/*turbopackIgnore: true*/ env.DATA_DIR || "data");
}

export function ratesDbPath(dir: string = dataDir()): string {
  return path.join(dir, "rates.sqlite");
}

export function openWriter(dbPath: string, nowIso: () => string = () => new Date().toISOString()): Db {
  if (dbPath !== ":memory:") fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  db.pragma("synchronous = NORMAL");
  db.pragma("foreign_keys = ON");
  migrate(db, nowIso);
  return db;
}

// Null when there is nothing this code can read: no file, a schema the worker
// hasn't brought up to date, or one written by newer code (after a rollback).
// The website then says rates are being collected.
export function openReader(dbPath: string): Db | null {
  if (!fs.existsSync(dbPath)) return null;
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  db.pragma("busy_timeout = 5000");
  if (schemaVersion(db) !== SCHEMA_VERSION) {
    db.close();
    return null;
  }
  return db;
}
