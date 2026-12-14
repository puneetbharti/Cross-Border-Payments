// Numbered schema migrations for rates.sqlite. Each one runs in its own
// transaction together with its schema_migrations row, so a failure leaves
// the database at the previous version.

import type Database from "better-sqlite3";

export interface Migration {
  version: number;
  sql: string;
}

const V1 = `
CREATE TABLE download_runs (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL,
  slot_key TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  outcome TEXT,
  http_status INTEGER,
  final_url TEXT,
  document_sha TEXT,
  error TEXT,
  UNIQUE (source_id, slot_key, attempt)
);
CREATE INDEX download_runs_source_started ON download_runs (source_id, started_at);

CREATE TABLE documents (
  sha256 TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  url TEXT NOT NULL,
  final_url TEXT,
  content_type TEXT,
  bytes INTEGER NOT NULL,
  fetched_at TEXT NOT NULL,
  etag TEXT,
  last_modified TEXT,
  server_date TEXT,
  has_signature INTEGER NOT NULL,
  path TEXT,
  acquired TEXT NOT NULL
);

CREATE TABLE bank_rates (
  bank_id TEXT NOT NULL,
  published_key TEXT NOT NULL,
  published_at TEXT,
  day TEXT NOT NULL,
  observed_ms INTEGER NOT NULL,
  rate REAL NOT NULL,
  usd_rate REAL,
  benchmark_rate REAL,
  document_sha TEXT,
  run_id INTEGER,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (bank_id, published_key)
);
CREATE INDEX bank_rates_day ON bank_rates (day);

CREATE TABLE benchmark_rates (
  date TEXT PRIMARY KEY,
  rate REAL NOT NULL,
  fetched_at TEXT NOT NULL,
  run_id INTEGER
);

CREATE TABLE held_readings (
  id INTEGER PRIMARY KEY,
  bank_id TEXT NOT NULL,
  published_key TEXT NOT NULL,
  published_at TEXT,
  rate REAL NOT NULL,
  usd_rate REAL,
  benchmark_rate REAL NOT NULL,
  markup REAL NOT NULL,
  reason TEXT NOT NULL,
  document_sha TEXT,
  run_id INTEGER,
  held_at TEXT NOT NULL,
  resolved TEXT
);
CREATE INDEX held_readings_bank_resolved ON held_readings (bank_id, resolved);

CREATE TABLE price_list_versions (
  bank_id TEXT NOT NULL,
  section_sha TEXT NOT NULL,
  valid_from TEXT,
  section_text TEXT NOT NULL,
  document_sha TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (bank_id, section_sha)
);

CREATE TABLE worker_heartbeat (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  at TEXT NOT NULL,
  version TEXT NOT NULL
);
`;

export const MIGRATIONS: Migration[] = [{ version: 1, sql: V1 }];

function hasMigrationsTable(db: Database.Database): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get() !== undefined;
}

export function schemaVersion(db: Database.Database): number {
  if (!hasMigrationsTable(db)) return 0;
  const v = db.prepare("SELECT MAX(version) FROM schema_migrations").pluck().get() as number | null;
  return v ?? 0;
}

export function migrate(
  db: Database.Database,
  nowIso: () => string,
  migrations: Migration[] = MIGRATIONS
): number {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
  const known = Math.max(0, ...migrations.map((m) => m.version));
  const current = schemaVersion(db);
  if (current > known) {
    throw new Error(`database schema version ${current} is newer than this code (${known})`);
  }
  const record = db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)");
  for (const m of [...migrations].sort((a, b) => a.version - b.version)) {
    if (m.version <= current) continue;
    db.transaction(() => {
      db.exec(m.sql);
      record.run(m.version, nowIso());
    })();
  }
  return schemaVersion(db);
}
