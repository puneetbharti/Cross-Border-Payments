import {
  addDays,
  easterSunday,
  isEcbWorkingDay,
  isIndiaWorkingDay,
  localParts,
  zonedTimeToUtcMs,
} from "../../lib/domain/calendar";

describe("calendars", () => {
  it("Easter Sunday 2026 and 2027", () => {
    expect(easterSunday(2026)).toBe("2026-04-05");
    expect(easterSunday(2027)).toBe("2027-03-28");
  });

  it("India: Sundays and 2nd/4th Saturdays off, 1st/3rd/5th Saturdays on", () => {
    expect(isIndiaWorkingDay("2026-12-05")).toBe(true);
    expect(isIndiaWorkingDay("2026-12-12")).toBe(false);
    expect(isIndiaWorkingDay("2026-12-19")).toBe(true);
    expect(isIndiaWorkingDay("2026-12-26")).toBe(false);
    expect(isIndiaWorkingDay("2026-12-13")).toBe(false);
    expect(isIndiaWorkingDay("2026-12-14")).toBe(true);
    expect(isIndiaWorkingDay("2026-08-29")).toBe(true);
  });

  it("ECB: weekends, 1 Jan, Good Friday, Easter Monday, 1 May, 25/26 Dec off", () => {
    for (const d of ["2026-04-03", "2026-04-06", "2027-03-26", "2027-03-29", "2026-05-01", "2026-12-25", "2026-12-26", "2027-01-01", "2026-12-12", "2027-12-26"]) {
      expect([d, isEcbWorkingDay(d)]).toEqual([d, false]);
    }
    for (const d of ["2026-12-14", "2026-04-07", "2026-12-24", "2026-04-02"]) {
      expect([d, isEcbWorkingDay(d)]).toEqual([d, true]);
    }
  });

  it("addDays crosses months and years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("local time", () => {
  it("localParts reads the wall clock in a time zone", () => {
    expect(localParts(Date.parse("2026-12-14T04:15:00Z"), "Asia/Kolkata")).toEqual({ date: "2026-12-14", time: "09:45" });
    expect(localParts(Date.parse("2026-12-14T20:00:00Z"), "Asia/Kolkata")).toEqual({ date: "2026-12-15", time: "01:30" });
    expect(localParts(Date.parse("2026-12-14T23:30:00Z"), "Europe/Berlin")).toEqual({ date: "2026-12-15", time: "00:30" });
  });

  it("zonedTimeToUtcMs handles the Berlin daylight-saving changes", () => {
    const z = (d: string) => new Date(zonedTimeToUtcMs(d, "16:30", "Europe/Berlin")).toISOString();
    expect(z("2026-03-27")).toBe("2026-03-27T15:30:00.000Z");
    expect(z("2026-03-30")).toBe("2026-03-30T14:30:00.000Z");
    expect(z("2026-10-23")).toBe("2026-10-23T14:30:00.000Z");
    expect(z("2026-10-26")).toBe("2026-10-26T15:30:00.000Z");
    expect(new Date(zonedTimeToUtcMs("2026-12-14", "09:45", "Asia/Kolkata")).toISOString()).toBe("2026-12-14T04:15:00.000Z");
  });
});
