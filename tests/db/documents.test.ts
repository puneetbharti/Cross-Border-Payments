import fs from "fs";
import os from "os";
import path from "path";
import zlib from "zlib";
import { openWriter, type Db } from "../../lib/db/connection";
import {
  getDocument,
  latestDocumentForSource,
  latestDocumentForUrl,
  pruneHtmlDocuments,
  readDocumentBytes,
  storeDocument,
  type DocumentMeta,
} from "../../lib/db/documents";
import { finishRun, startRun } from "../../lib/db/runs";
import { sha256Hex } from "../../lib/fetch/verify";

const enc = (s: string) => new TextEncoder().encode(s);
const bytes = enc("<html><body>Punjab National Bank</body></html>");
const meta: DocumentMeta = {
  sha256: sha256Hex(bytes),
  sourceId: "pnb",
  format: "html",
  url: "https://pnb.bank.in/x",
  finalUrl: null,
  contentType: "text/html",
  fetchedAt: "2026-12-14T04:15:00.000Z",
  etag: null,
  lastModified: null,
  serverDate: null,
  hasSignature: false,
  acquired: "download",
};
const metaFor = (b: Uint8Array, over: Partial<DocumentMeta>): DocumentMeta => ({ ...meta, ...over, sha256: sha256Hex(b) });

let db: Db;
let dir: string;
beforeEach(() => {
  db = openWriter(":memory:");
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "docs-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const docsDir = () => path.join(dir, "documents");

describe("documents", () => {
  it("stores the gzipped original and reads it back byte for byte", () => {
    const row = storeDocument(db, dir, meta, bytes);
    expect(row.path).toBe(`documents/${meta.sha256}.html.gz`);
    expect(row.bytes).toBe(bytes.length);
    expect(zlib.gunzipSync(fs.readFileSync(path.join(dir, row.path!)))).toEqual(Buffer.from(bytes));
    expect(readDocumentBytes(dir, row)).toEqual(bytes);
    expect(getDocument(db, meta.sha256)).toEqual(row);
  });

  it("refuses bytes that don't match the fingerprint", () => {
    expect(() => storeDocument(db, dir, { ...meta, sha256: "0".repeat(64) }, bytes)).toThrow(/fingerprint/);
    expect(fs.existsSync(docsDir()) ? fs.readdirSync(docsDir()) : []).toEqual([]);
    expect(getDocument(db, "0".repeat(64))).toBeUndefined();
  });

  it("the same bytes twice give one row, the first fetch time, one file", () => {
    storeDocument(db, dir, meta, bytes);
    const again = storeDocument(db, dir, { ...meta, fetchedAt: "2026-12-15T04:15:00.000Z" }, bytes);
    expect(again.fetchedAt).toBe(meta.fetchedAt);
    expect(db.prepare("SELECT COUNT(*) FROM documents").pluck().get()).toBe(1);
    expect(fs.readdirSync(docsDir())).toHaveLength(1);
  });

  it("leaves no temporary files behind", () => {
    storeDocument(db, dir, meta, bytes);
    expect(fs.readdirSync(docsDir())).toEqual([`${meta.sha256}.html.gz`]);
  });

  it("latestDocumentForSource returns the newest fetch for that source only", () => {
    const b2 = enc("<html>Punjab National Bank v2</html>");
    const b3 = enc("%PDF-1.4 HDFC BANK");
    storeDocument(db, dir, meta, bytes);
    storeDocument(db, dir, metaFor(b2, { fetchedAt: "2026-12-14T08:00:00.000Z", etag: '"v2"' }), b2);
    storeDocument(db, dir, metaFor(b3, { sourceId: "hdfc", format: "pdf", fetchedAt: "2026-12-14T09:00:00.000Z" }), b3);
    expect(latestDocumentForSource(db, "pnb")).toEqual(expect.objectContaining({ sha256: sha256Hex(b2), etag: '"v2"' }));
    expect(latestDocumentForSource(db, "sbi")).toBeUndefined();
  });

  it("prunes HTML not seen for 180 days and keeps PDFs and the row", () => {
    const pdf = enc("%PDF-1.4 HDFC BANK");
    const html = storeDocument(db, dir, { ...meta, fetchedAt: "2026-01-01T00:00:00.000Z" }, bytes);
    const kept = storeDocument(db, dir, metaFor(pdf, { sourceId: "hdfc", format: "pdf", fetchedAt: "2026-01-01T00:00:00.000Z" }), pdf);
    expect(pruneHtmlDocuments(db, dir, "2026-07-01T00:00:00.000Z")).toBe(1);
    expect(getDocument(db, html.sha256)?.path).toBeNull();
    expect(fs.existsSync(path.join(dir, html.path!))).toBe(false);
    expect(fs.existsSync(path.join(dir, kept.path!))).toBe(true);
    expect(() => readDocumentBytes(dir, getDocument(db, html.sha256)!)).toThrow();
  });

  it("keeps an old HTML file that a recent run downloaded again", () => {
    const html = storeDocument(db, dir, { ...meta, fetchedAt: "2026-01-01T00:00:00.000Z" }, bytes);
    const id = startRun(db, { sourceId: "pnb", slotKey: "s", attempt: 1, startedAt: "2026-07-15T00:00:00.000Z" });
    finishRun(db, id, { finishedAt: "2026-07-15T00:00:10.000Z", outcome: "ok", documentSha: html.sha256 });
    expect(pruneHtmlDocuments(db, dir, "2026-07-01T00:00:00.000Z")).toBe(0);
    expect(fs.existsSync(path.join(dir, html.path!))).toBe(true);
  });

  it("writes a pruned file back when the same bytes are downloaded again", () => {
    storeDocument(db, dir, { ...meta, fetchedAt: "2026-01-01T00:00:00.000Z" }, bytes);
    pruneHtmlDocuments(db, dir, "2026-07-01T00:00:00.000Z");
    const back = storeDocument(db, dir, { ...meta, fetchedAt: "2026-07-02T00:00:00.000Z" }, bytes);
    expect(back.path).toBe(`documents/${meta.sha256}.html.gz`);
    expect(readDocumentBytes(dir, back)).toEqual(bytes);
  });

  it("latestDocumentForUrl returns the newest copy of that exact link", () => {
    const b2 = enc("<html>Punjab National Bank v2</html>");
    storeDocument(db, dir, meta, bytes);
    storeDocument(db, dir, metaFor(b2, { url: "https://pnb.bank.in/other", fetchedAt: "2026-12-14T08:00:00.000Z" }), b2);
    expect(latestDocumentForUrl(db, "pnb", meta.url)?.sha256).toBe(meta.sha256);
    expect(latestDocumentForUrl(db, "pnb", "https://pnb.bank.in/none")).toBeUndefined();
  });
});
