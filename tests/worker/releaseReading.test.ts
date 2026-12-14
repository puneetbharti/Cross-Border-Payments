import { holdReading } from "../../lib/db/heldReadings";
import { latestBankRate } from "../../lib/db/rates";
import { openWriter } from "../../lib/db/connection";
import { listHeld, releaseHeld } from "../../worker/releaseReading";

const hold = {
  bankId: "pnb", publishedAt: "2026-12-14", rate: 91, usdRate: null, benchmarkRate: 100, markup: 0.09,
  reason: "range: rate 91 …", documentSha: null, runId: null, heldAt: "2026-12-14T08:40:00.000Z",
};

describe("release-reading", () => {
  it("lists a bank's unresolved held readings and releases one into the shown rates", () => {
    const db = openWriter(":memory:");
    const id = holdReading(db, hold);
    expect(listHeld(db, "pnb").map((h) => h.id)).toEqual([id]);
    releaseHeld(db, "pnb", id);
    expect(latestBankRate(db, "pnb")!.rate).toBe(91);
    expect(db.prepare("SELECT resolved FROM held_readings WHERE id = ?").pluck().get(id)).toBe("accepted_operator");
    expect(listHeld(db, "pnb")).toEqual([]);
  });

  it("refuses an id that belongs to another bank or is already resolved", () => {
    const db = openWriter(":memory:");
    const id = holdReading(db, hold);
    expect(() => releaseHeld(db, "hdfc", id)).toThrow(/not an unresolved held reading of hdfc/);
    releaseHeld(db, "pnb", id);
    expect(() => releaseHeld(db, "pnb", id)).toThrow(/not an unresolved held reading of pnb/);
  });
});
