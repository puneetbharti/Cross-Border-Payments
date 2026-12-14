// Docker health check: healthy while the worker's heartbeat is younger
// than 3 minutes (it is written every minute).

import { openReader, ratesDbPath } from "../lib/db/connection";
import { heartbeatAgeMs } from "../lib/db/heartbeat";

const MAX_AGE_MS = 180_000;

const db = openReader(ratesDbPath());
const age = db ? heartbeatAgeMs(db, Date.now()) : null;
db?.close();
process.exit(age !== null && age < MAX_AGE_MS ? 0 : 1);
