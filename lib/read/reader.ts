// The website's one read-only connection to rates.sqlite. Until the worker
// has created the file (or migrated it), there is nothing to read and
// callers get null; each request tries again.

import { openReader, ratesDbPath, type Db } from "../db/connection";

let reader: Db | null = null;

export function getReader(): Db | null {
  if (!reader) reader = openReader(ratesDbPath());
  return reader;
}
