import { openWriter, type Db } from "../../lib/db/connection";
import { getPriceListVersion, latestPriceListVersion, recordPriceListVersion } from "../../lib/db/priceLists";

const v = { bankId: "deutsche", sectionSha: "a".repeat(64), validFrom: "2026-10-01", sectionText: "SEPA-Überweisung …", documentSha: "d".repeat(64) };
let db: Db;
beforeEach(() => {
  db = openWriter(":memory:");
});

describe("price-list versions", () => {
  it("records a new section once and then only moves last-seen forward", () => {
    expect(recordPriceListVersion(db, { ...v, seenAt: "2026-12-14T06:00:00.000Z" })).toBe("new");
    expect(recordPriceListVersion(db, { ...v, documentSha: "e".repeat(64), seenAt: "2026-12-15T06:00:00.000Z" })).toBe("seen");
    expect(getPriceListVersion(db, v.bankId, v.sectionSha)).toEqual({
      ...v,
      firstSeenAt: "2026-12-14T06:00:00.000Z",
      lastSeenAt: "2026-12-15T06:00:00.000Z",
    });
  });

  it("latestPriceListVersion is the most recently seen section", () => {
    recordPriceListVersion(db, { ...v, seenAt: "2026-12-14T06:00:00.000Z" });
    recordPriceListVersion(db, { ...v, sectionSha: "b".repeat(64), seenAt: "2026-12-15T06:00:00.000Z" });
    expect(latestPriceListVersion(db, v.bankId)?.sectionSha).toBe("b".repeat(64));
    expect(latestPriceListVersion(db, "ing")).toBeUndefined();
  });
});
