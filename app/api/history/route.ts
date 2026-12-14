import { connection } from "next/server";
import { getRateHistory } from "@/lib/db/rates";
import { sharedReader } from "@/lib/read/reader";

const MAX_DAYS = 365;

// GET /api/history?days=30 — daily bank rates and ECB reference rates.
export async function GET(request: Request) {
  const daysParam = new URL(request.url).searchParams.get("days");
  const days = daysParam === null ? 30 : Number(daysParam);
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) {
    return Response.json({ error: `days must be a whole number from 1 to ${MAX_DAYS}` }, { status: 400 });
  }
  await connection();
  const now = Date.now();
  const sinceDate = new Date(now - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  // untilDate lets the chart lay out its x-axis without reading the clock
  // while rendering (which pre-rendering with cacheComponents forbids).
  const untilDate = new Date(now).toISOString().slice(0, 10);
  const history = sharedReader().read((db) =>
    db ? getRateHistory(db, { sinceDate }) : { benchmark: [], banks: {}, collectingSince: null }
  );
  return Response.json({ days, sinceDate, untilDate, ...history });
}
