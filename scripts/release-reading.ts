// npm run release-reading -- <bankId>        list the bank's held readings
// npm run release-reading -- <bankId> <id>   accept one after review

import { openWriter, ratesDbPath } from "../lib/db/connection";
import { listHeld, releaseHeld } from "../worker/releaseReading";

const [bankId, idArg] = process.argv.slice(2);
if (!bankId) {
  console.error("usage: release-reading <bankId> [id]");
  process.exit(2);
}
const db = openWriter(ratesDbPath());
try {
  if (idArg === undefined) {
    const held = listHeld(db, bankId);
    if (held.length === 0) console.log(`No held readings for ${bankId}.`);
    for (const h of held) {
      console.log(
        `#${h.id}  rate ${h.rate} (ECB ${h.benchmarkRate}, markup ${(h.markup * 100).toFixed(2)}%)  ` +
          `sheet ${h.publishedAt ?? "undated"}  held ${h.heldAt}\n      ${h.reason}\n      document ${h.documentSha ?? "none"}`
      );
    }
  } else {
    releaseHeld(db, bankId, Number(idArg));
    console.log(`Released #${idArg}: it is now ${bankId}'s shown rate if it is the newest sheet.`);
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
} finally {
  db.close();
}
