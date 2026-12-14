// Fee sections seen in European price lists, one row per distinct section.
// Whether a section is approved lives in code (approvedSectionSha), not here.

import type { Db } from "./connection";

export interface PriceListVersion {
  bankId: string;
  sectionSha: string;
  validFrom: string | null;
  sectionText: string;
  documentSha: string;
  firstSeenAt: string;
  lastSeenAt: string;
}

interface PriceListRecord {
  bank_id: string;
  section_sha: string;
  valid_from: string | null;
  section_text: string;
  document_sha: string;
  first_seen_at: string;
  last_seen_at: string;
}

const toVersion = (r: PriceListRecord): PriceListVersion => ({
  bankId: r.bank_id,
  sectionSha: r.section_sha,
  validFrom: r.valid_from,
  sectionText: r.section_text,
  documentSha: r.document_sha,
  firstSeenAt: r.first_seen_at,
  lastSeenAt: r.last_seen_at,
});

export function recordPriceListVersion(
  db: Db,
  v: { bankId: string; sectionSha: string; validFrom: string | null; sectionText: string; documentSha: string; seenAt: string }
): "new" | "seen" {
  const info = db
    .prepare(
      `INSERT OR IGNORE INTO price_list_versions
         (bank_id, section_sha, valid_from, section_text, document_sha, first_seen_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(v.bankId, v.sectionSha, v.validFrom, v.sectionText, v.documentSha, v.seenAt, v.seenAt);
  if (info.changes === 1) return "new";
  db.prepare(
    "UPDATE price_list_versions SET last_seen_at = MAX(last_seen_at, ?) WHERE bank_id = ? AND section_sha = ?"
  ).run(v.seenAt, v.bankId, v.sectionSha);
  return "seen";
}

export function getPriceListVersion(db: Db, bankId: string, sectionSha: string): PriceListVersion | undefined {
  const r = db
    .prepare("SELECT * FROM price_list_versions WHERE bank_id = ? AND section_sha = ?")
    .get(bankId, sectionSha) as PriceListRecord | undefined;
  return r && toVersion(r);
}

export function latestPriceListVersion(db: Db, bankId: string): PriceListVersion | undefined {
  const r = db
    .prepare("SELECT * FROM price_list_versions WHERE bank_id = ? ORDER BY last_seen_at DESC LIMIT 1")
    .get(bankId) as PriceListRecord | undefined;
  return r && toVersion(r);
}
