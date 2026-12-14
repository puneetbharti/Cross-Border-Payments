// Downloaded originals: kept gzipped on disk under their SHA-256, with their
// details in the documents table, so every stored figure can be traced to
// the exact file it came from.

import crypto from "crypto";
import fs from "fs";
import path from "path";
import zlib from "zlib";
import { sha256Hex } from "../fetch/verify";
import type { Db } from "./connection";

export type DocumentFormat = "pdf" | "html" | "xml";

export interface DocumentMeta {
  sha256: string;
  sourceId: string;
  format: DocumentFormat;
  url: string;
  finalUrl: string | null;
  contentType: string | null;
  fetchedAt: string;
  etag: string | null;
  lastModified: string | null;
  serverDate: string | null;
  hasSignature: boolean;
  acquired: "download" | "manual_import";
}

export interface DocumentRow extends Omit<DocumentMeta, "format"> {
  bytes: number;
  path: string | null;
}

interface DocumentRecord {
  sha256: string;
  source_id: string;
  url: string;
  final_url: string | null;
  content_type: string | null;
  bytes: number;
  fetched_at: string;
  etag: string | null;
  last_modified: string | null;
  server_date: string | null;
  has_signature: number;
  path: string | null;
  acquired: "download" | "manual_import";
}

function toDocumentRow(r: DocumentRecord): DocumentRow {
  return {
    sha256: r.sha256,
    sourceId: r.source_id,
    url: r.url,
    finalUrl: r.final_url,
    contentType: r.content_type,
    bytes: r.bytes,
    fetchedAt: r.fetched_at,
    etag: r.etag,
    lastModified: r.last_modified,
    serverDate: r.server_date,
    hasSignature: r.has_signature === 1,
    path: r.path,
    acquired: r.acquired,
  };
}

export function documentPath(sha256: string, format: DocumentFormat): string {
  return `documents/${sha256}.${format}.gz`;
}

// Written under a temporary name and renamed, so a crash never leaves a
// half-written file under the final name.
function writeGzipped(finalPath: string, bytes: Uint8Array): void {
  fs.mkdirSync(path.dirname(finalPath), { recursive: true });
  const tmp = `${finalPath}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  try {
    fs.writeFileSync(tmp, zlib.gzipSync(bytes));
    fs.renameSync(tmp, finalPath);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

export function storeDocument(db: Db, dataDir: string, meta: DocumentMeta, bytes: Uint8Array): DocumentRow {
  const actual = sha256Hex(bytes);
  if (actual !== meta.sha256) {
    throw new Error(`document bytes don't match fingerprint (expected ${meta.sha256}, got ${actual})`);
  }
  const rel = documentPath(meta.sha256, meta.format);
  const abs = path.join(dataDir, rel);
  if (!fs.existsSync(abs)) writeGzipped(abs, bytes);

  db.prepare(
    `INSERT INTO documents (sha256, source_id, url, final_url, content_type, bytes, fetched_at,
                            etag, last_modified, server_date, has_signature, path, acquired)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(sha256) DO UPDATE SET path = excluded.path WHERE documents.path IS NULL`
  ).run(
    meta.sha256, meta.sourceId, meta.url, meta.finalUrl, meta.contentType, bytes.length, meta.fetchedAt,
    meta.etag, meta.lastModified, meta.serverDate, meta.hasSignature ? 1 : 0, rel, meta.acquired
  );
  return getDocument(db, meta.sha256)!;
}

export function getDocument(db: Db, sha256: string): DocumentRow | undefined {
  const r = db.prepare("SELECT * FROM documents WHERE sha256 = ?").get(sha256) as DocumentRecord | undefined;
  return r && toDocumentRow(r);
}

export function latestDocumentForSource(db: Db, sourceId: string): DocumentRow | undefined {
  const r = db
    .prepare("SELECT * FROM documents WHERE source_id = ? ORDER BY fetched_at DESC LIMIT 1")
    .get(sourceId) as DocumentRecord | undefined;
  return r && toDocumentRow(r);
}

// The last copy of this exact link: its ETag / Last-Modified are what a
// conditional request for that link may send.
export function latestDocumentForUrl(db: Db, sourceId: string, url: string): DocumentRow | undefined {
  const r = db
    .prepare("SELECT * FROM documents WHERE source_id = ? AND url = ? ORDER BY fetched_at DESC LIMIT 1")
    .get(sourceId, url) as DocumentRecord | undefined;
  return r && toDocumentRow(r);
}

export function readDocumentBytes(dataDir: string, row: DocumentRow): Uint8Array {
  if (!row.path) throw new Error(`document ${row.sha256} is no longer kept on disk`);
  return new Uint8Array(zlib.gunzipSync(fs.readFileSync(path.join(dataDir, row.path))));
}

// HTML snapshots are deleted once not seen for the retention period: seen
// means fetched first, or downloaded again by a later run. The row stays.
export function pruneHtmlDocuments(db: Db, dataDir: string, cutoffIso: string): number {
  const stale = db
    .prepare(
      `SELECT d.sha256, d.path FROM documents d
        WHERE d.path LIKE '%.html.gz'
          AND MAX(d.fetched_at, COALESCE((SELECT MAX(r.started_at) FROM download_runs r
                                           WHERE r.document_sha = d.sha256), '')) < ?`
    )
    .all(cutoffIso) as { sha256: string; path: string }[];
  const clear = db.prepare("UPDATE documents SET path = NULL WHERE sha256 = ?");
  for (const doc of stale) {
    fs.rmSync(path.join(dataDir, doc.path), { force: true });
    clear.run(doc.sha256);
  }
  return stale.length;
}
