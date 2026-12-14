import { connection } from "next/server";
import { BANK_SOURCES } from "@/lib/sources/indianBanks";
import { getReader } from "@/lib/read/reader";
import { loadStatus } from "@/lib/read/status";

const SOURCE_IDS = [...BANK_SOURCES.map((s) => s.bankId), "ecb"];

// GET /api/status — public per-source health: last success, last outcome,
// failures in a row, latest rate date, held readings, worker heartbeat.
export async function GET() {
  await connection();
  return Response.json(loadStatus(getReader(), Date.now(), SOURCE_IDS), {
    headers: { "Cache-Control": "no-store" },
  });
}
