// Seeds the test database before any test runs (local mode only). The
// servers may already be up: the website re-checks the database file on
// every request, so it picks up the new file.

import fs from "fs";
import path from "path";
import { E2E_DATA, EMPTY_DIR, SEEDED_DIR, seedRates } from "./fixtures/seed";
import { isRemote } from "./helpers";

export default function globalSetup() {
  if (isRemote) return;
  const seeded = seedRates(SEEDED_DIR);
  fs.writeFileSync(path.join(E2E_DATA, "seeded.json"), JSON.stringify(seeded, null, 2));
  fs.rmSync(EMPTY_DIR, { recursive: true, force: true });
  fs.mkdirSync(EMPTY_DIR, { recursive: true });
}
