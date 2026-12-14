import {
  MAX_INDIA_WORKING_DAYS,
  ecbOverdue,
  indiaToday,
  indiaWorkingDaysAfter,
  isRateFresh,
  latestExpectedEcbDate,
  shortDate,
} from "../../lib/read/freshness";

const at = (iso: string) => Date.parse(iso);

describe("bank rate freshness", () => {
  it("the limit is 2 India working days", () => expect(MAX_INDIA_WORKING_DAYS).toBe(2));

  it("counts India working days after the rate day", () => {
    expect(indiaWorkingDaysAfter("2026-12-11", "2026-12-14")).toBe(1); // Sat 12 (2nd) and Sun 13 off
    expect(indiaWorkingDaysAfter("2026-12-11", "2026-12-16")).toBe(3);
    expect(indiaWorkingDaysAfter("2026-12-14", "2026-12-14")).toBe(0);
    expect(indiaWorkingDaysAfter("2026-12-18", "2026-12-21")).toBe(2); // Sat 19 (3rd) is on
  });

  it("a Friday rate is fresh until Tuesday and stale on Wednesday", () => {
    expect(isRateFresh("2026-12-11", at("2026-12-15T12:00:00Z"))).toBe(true);
    expect(isRateFresh("2026-12-11", at("2026-12-16T05:00:00Z"))).toBe(false);
  });

  it("today is the IST date near midnight", () => {
    expect(indiaToday(at("2026-12-15T18:00:00Z"))).toBe("2026-12-15"); // 23:30 IST
    expect(indiaToday(at("2026-12-15T18:31:00Z"))).toBe("2026-12-16"); // 00:01 IST
    expect(isRateFresh("2026-12-11", at("2026-12-15T18:29:00Z"))).toBe(true);
    expect(isRateFresh("2026-12-11", at("2026-12-15T18:31:00Z"))).toBe(false);
  });

  it("shortDate", () => {
    expect(shortDate("2026-12-11")).toBe("11 Dec");
    expect(shortDate("2027-01-05")).toBe("5 Jan");
  });
});

describe("ECB overdue warning", () => {
  it("expected date is the last working day published more than 2 hours ago", () => {
    expect(latestExpectedEcbDate(at("2026-12-14T16:59:00Z"))).toBe("2026-12-11"); // Mon 17:59 Berlin: not yet
    expect(latestExpectedEcbDate(at("2026-12-14T17:00:00Z"))).toBe("2026-12-14"); // Mon 18:00 Berlin
  });

  it("no ECB warning over Easter 2027", () => {
    for (const iso of ["2027-03-26T19:00:00Z", "2027-03-29T19:00:00Z", "2027-03-30T15:00:00Z"]) {
      expect([iso, ecbOverdue("2027-03-25", at(iso))]).toEqual([iso, false]);
    }
    expect(ecbOverdue("2027-03-25", at("2027-03-30T17:00:00Z"))).toBe(true); // Tue 19:00 CEST
  });

  it("warns on an ordinary Tuesday evening with only Friday's rate", () => {
    expect(ecbOverdue("2026-12-11", at("2026-12-15T18:00:00Z"))).toBe(true);
    expect(ecbOverdue("2026-12-14", at("2026-12-15T14:00:00Z"))).toBe(false); // Tue 15:00 Berlin
  });
});
