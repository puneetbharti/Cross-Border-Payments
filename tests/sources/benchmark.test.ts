import { ECB_DAILY, ECB_HIST_90D, parseEcbInr } from "../../lib/sources/benchmark";
import { ECB_FIXTURE } from "./ecbFixture";



describe("ECB feed", () => {
  it("declares only the ECB's own host and identity", () => {
    for (const s of [ECB_DAILY, ECB_HIST_90D]) {
      expect(s).toEqual(expect.objectContaining({ sourceId: "ecb", format: "xml", allowedHosts: ["www.ecb.europa.eu"] }));
      expect(s.url.startsWith("https://www.ecb.europa.eu/stats/eurofxref/")).toBe(true);
      expect(s.identity.test("<gesmes:name>European Central Bank</gesmes:name>")).toBe(true);
    }
  });

  it("parseEcbInr reads the INR rate of every date", () => {
    expect(parseEcbInr(ECB_FIXTURE)).toEqual([
      { date: "2026-12-10", rate: 99.95 },
      { date: "2026-12-11", rate: 100.004 },
    ]);
  });

  it("a date without INR or with a bad rate is skipped", () => {
    const xml = `<Cube><Cube time="2026-12-09"><Cube currency="USD" rate="1.08"/></Cube><Cube time="2026-12-08"><Cube currency="INR" rate="0"/></Cube><Cube time="2026-12-07"><Cube currency="INR" rate="99.1"/></Cube></Cube>`;
    expect(parseEcbInr(xml)).toEqual([{ date: "2026-12-07", rate: 99.1 }]);
  });
});
