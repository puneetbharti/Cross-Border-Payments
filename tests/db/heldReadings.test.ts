import { openWriter, type Db } from "../../lib/db/connection";
import { acceptHeld, holdReading, supersedeHeld, unresolvedHeld, type HoldInput } from "../../lib/db/heldReadings";
import { insertBankRate, latestBankRate } from "../../lib/db/rates";

const hold: HoldInput = {
  bankId: "pnb",
  publishedAt: "2026-12-14T14:00:00+05:30",
  rate: 91,
  usdRate: null,
  benchmarkRate: 100.004,
  markup: 0.09,
  reason: "markup moved 3.1 points",
  documentSha: null,
  runId: null,
  heldAt: "2026-12-14T08:40:00.000Z",
};
const count = (db: Db) => db.prepare("SELECT COUNT(*) FROM bank_rates").pluck().get();
let db: Db;
beforeEach(() => {
  db = openWriter(":memory:");
});

describe("held readings", () => {
  it("a held reading is stored but never becomes the shown rate", () => {
    holdReading(db, hold);
    expect(unresolvedHeld(db, "pnb")).toEqual([
      expect.objectContaining({ rate: 91, markup: 0.09, resolved: null, publishedKey: hold.publishedAt, reason: hold.reason }),
    ]);
    expect(latestBankRate(db, "pnb")).toBeUndefined();
  });

  it("an undated held reading is keyed by the hour it was held", () => {
    holdReading(db, { ...hold, publishedAt: null });
    expect(unresolvedHeld(db, "pnb")[0].publishedKey).toBe("fetched:2026-12-14T08");
  });

  it("refuses a bad rate or benchmark", () => {
    expect(() => holdReading(db, { ...hold, rate: NaN })).toThrow(RangeError);
    expect(() => holdReading(db, { ...hold, benchmarkRate: 0 })).toThrow(RangeError);
  });

  it("accepting moves readings into bank_rates and resolves them", () => {
    const a = holdReading(db, hold);
    const b = holdReading(db, { ...hold, publishedAt: "2026-12-15T14:00:00+05:30", rate: 91.1 });
    expect(acceptHeld(db, [a, b], "accepted_auto")).toBe(2);
    expect(unresolvedHeld(db, "pnb")).toEqual([]);
    expect(latestBankRate(db, "pnb")).toEqual(expect.objectContaining({ rate: 91.1, benchmarkRate: 100.004, fetchedAt: hold.heldAt }));
    expect(db.prepare("SELECT DISTINCT resolved FROM held_readings").pluck().all()).toEqual(["accepted_auto"]);
  });

  it("accepting a sheet that is already stored resolves it without a duplicate", () => {
    insertBankRate(db, { bankId: "pnb", publishedAt: hold.publishedAt, fetchedAt: hold.heldAt, rate: 91, usdRate: null, benchmarkRate: 100.004, documentSha: null, runId: null });
    const a = holdReading(db, hold);
    expect(acceptHeld(db, [a], "accepted_operator")).toBe(0);
    expect(count(db)).toBe(1);
    expect(unresolvedHeld(db, "pnb")).toEqual([]);
  });

  it("an unknown or resolved id changes nothing", () => {
    const a = holdReading(db, hold);
    expect(() => acceptHeld(db, [a, 999], "accepted_operator")).toThrow(/999/);
    expect(unresolvedHeld(db, "pnb").map((h) => h.id)).toEqual([a]);
    expect(count(db)).toBe(0);
    supersedeHeld(db, [a]);
    expect(() => acceptHeld(db, [a], "accepted_operator")).toThrow();
    expect(count(db)).toBe(0);
  });

  it("supersedeHeld marks readings superseded", () => {
    const a = holdReading(db, hold);
    supersedeHeld(db, [a]);
    expect(db.prepare("SELECT resolved FROM held_readings WHERE id = ?").pluck().get(a)).toBe("superseded");
    expect(unresolvedHeld(db, "pnb")).toEqual([]);
  });
});
