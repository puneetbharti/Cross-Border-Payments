import { readQuote as fetchBankQuote } from "../helpers/readQuote";
import {
  htmlToText,
  ICICI_SOURCE,
  INDUSIND_SOURCE,
  IOB_SOURCE,
  BOB_SOURCE,
  PNB_SOURCE,
  CANARA_SOURCE,
  BANK_SOURCES,
} from "../../lib/sources/indianBanks";
import type { RateSource } from "../../lib/sources/indianBanks";
import { SourceFetchError } from "../../lib/fetch/errors";
import { computeQuoteCost } from "../../lib/domain/costEngine";

// Fixtures mirror the structure of each bank's live rate page/PDF as fetched
// on 2026-12-13 (sheets dated 11 Dec 2026), abbreviated to the rows needed.
// HTML pages are fed through the same htmlToText the production path uses.

const ICICI_HTML = `
<div class="rate-head">Last updated on: <span>11-12-2026</span> <span>02:54:52 PM</span></div>
<table>
  <tr><th>Currency</th><th colspan="4">Bank Buying Rate</th><th colspan="5">Bank Selling Rate</th></tr>
  <tr><th></th><th>TT Buying rate</th><th>Bills Buying rate</th><th>Currency notes</th><th>Forex Prepaid card</th>
      <th>TT Selling Rate</th><th>Bills Selling rate</th><th>Currency notes</th><th>Forex Prepaid card</th><th>Demand Draft</th></tr>
  <tr><td>United States Dollar (USD)</td><td>90.86</td><td>90.86</td><td>90.86</td><td>90.86</td><td>93.71</td><td>93.71</td><td>93.71</td><td>93.71</td><td>94.03</td></tr>
  <tr><td>Euro (EUR)</td><td>97.98</td><td>97.98</td><td>97.98</td><td>97.98</td><td>102.22</td><td>102.22</td><td>102.22</td><td>102.22</td><td>102.22</td></tr>
</table>
<p>2. The card rates are applicable for forex transactions up to USD 25,000 or equivalent.</p>
<footer>© ICICI Bank Ltd.</footer>`;

const INDUSIND_HTML = `
<table><tr><th>Tenure</th><th>USD</th><th>EURO</th><th>GBP</th></tr><tr><td>| USD | EURO |</td><td>4.00</td></tr></table>
<p>As on 11-12-2026 (Major Currencies)</p>
<table>
  <tr><th>Currency</th><th>Description</th><th>TT Buy</th><th>TT Sell</th><th>Fx Card / TC Buy</th><th>Fx Card / TC Sell</th></tr>
  <tr><td>EUR</td><td>EURO</td><td>98.19</td><td>101.5</td><td>97.44</td><td>102.25</td></tr>
  <tr><td>USD</td><td>U.S. DOLLARS</td><td>91.44</td><td>94.44</td><td>90.65</td><td>95.2</td></tr>
</table>
<p>Card Rates to be applied for all FX transactions upto USD 25,000 or equivalent in other currencies.</p>
<footer>IndusInd Bank Ltd.</footer>`;

const IOB_HTML = `
<div>Last Updated: 11.12.2026</div>
<h3>INDIAN OVERSEAS BANK, TREASURY, CENTRAL OFFICE</h3>
<p>CARD RATES - <b>11.12.2026</b> updated at <b>10.20 AM</b></p>
<table>
  <tr><th>UNIT</th><th>CURRENCY</th><th>TT Buy</th><th>TT Sell</th><th>Bill Buy</th><th>Bill Sell</th></tr>
  <tr><td>1</td><td>USD</td><td>92.37</td><td>92.93</td><td>92.32</td><td>92.98</td></tr>
  <tr><td>1</td><td>EUR</td><td>99.24</td><td>100.24</td><td>99.19</td><td>100.29</td></tr>
</table>`;

const BOB_HTML = `
<title>Forex Card Rates | Bank of Baroda</title>
<p>Rates quoted are in rupees for one unit of foreign currency except for JPY which is quoted for 100 units.</p>
<p>Card Rates at 09:00 AM 11.12.2026</p>
<table>
  <tr><th>Currency</th><th>TTSell</th><th>BillSell</th><th>TTBuy</th><th>BillBuy</th><th>TCBuy</th><th>TCSell</th><th>CNBuy</th><th>CNSell</th></tr>
  <tr><td>USD</td><td>93.20</td><td>93.38</td><td>92.26</td><td>92.17</td><td>91.30</td><td>93.65</td><td>90.85</td><td>94.10</td></tr>
  <tr><td>EUR</td><td>100.88</td><td>101.08</td><td>99.01</td><td>98.96</td><td>98.00</td><td>101.40</td><td>97.50</td><td>101.90</td></tr>
</table>`;

// PNB publishes a PDF; this is pdf-parse's actual extraction order (header
// labels come out scrambled, but each row's numbers keep the visual order:
// TT BUY first — confirmed against the rendered sheet).
const PNB_PDF_TEXT = `Card Rate dated 11/12/2026 04:00PM
Punjab National Bank,
REPORT FOR CARD RATE
S.NO CURRENCY 	CPC 	WTCS
TT BUY 	TT SELL TC BUY TC SELL BILL BUY BILL SELL 	FC BUY 	FC SELL
1 	USD 	92.13 	92.83 	91.57 	93.40 	92.07 	92.99 	92.04 	91.16 	93.57 	92.58
2 	EUR 	99.32 	100.61 	98.56 	101.65 	99.22 	100.81 	99.31 	97.71 	101.77 100.10
TC CARD RATE	TT CARD RATE 	BILL CARD RATE 	CURRENCY NOTES`;

const BENCHMARK_RATE = 100.004; // EUR/INR interbank, ECB data dated 2026-12-11

function htmlDeps(html: string) {
  return {
    fetchPdf: async () => new TextEncoder().encode(html).buffer as ArrayBuffer,
    extractText: async () => {
      throw new Error("HTML sources must not go through the PDF extractor");
    },
    nowIso: () => "2026-12-13T12:00:00.000Z",
  };
}

const pdfDeps = (text: string) => ({
  fetchPdf: async () => new ArrayBuffer(0),
  extractText: async () => text,
  nowIso: () => "2026-12-13T12:00:00.000Z",
});

describe("htmlToText", () => {
  it("separates table cells and drops scripts, styles and markup", () => {
    const text = htmlToText(
      "<style>.x{}</style><script>var a = '<td>9</td>';</script><tr><td>Euro&nbsp;(EUR)</td><td>97.98</td></tr>"
    );
    expect(text).toContain("Euro (EUR) | 97.98");
    expect(text).not.toContain("var a");
    expect(text).not.toContain(".x{}");
  });
});

describe("web-page rate sources", () => {
  it("ICICI: TT buying rate, IST timestamp, web-page provenance", async () => {
    const quote = await fetchBankQuote(ICICI_SOURCE, BENCHMARK_RATE, htmlDeps(ICICI_HTML));
    expect(quote.provider_id).toBe("icici");
    expect(quote.quoted_rate).toBe(97.98);
    expect(quote.published_at).toBe("2026-12-11T14:54:52+05:30");
    expect(quote.provenance).toBe("official_webpage");
  });

  it("ICICI: caps the amount at USD 25,000, converted through the page's own USD and EUR rates", async () => {
    const quote = await fetchBankQuote(ICICI_SOURCE, BENCHMARK_RATE, htmlDeps(ICICI_HTML));
    expect(quote.amount_tier.max).toBeCloseTo((25_000 * 90.86) / 97.98, 6);
    expect(computeQuoteCost(quote, BENCHMARK_RATE, 24_000).excluded_reason).toMatch(/^maximum transfer:/);
  });

  it("IndusInd: skips the deposit tables that also mention EURO, reads the TT buy column", async () => {
    const quote = await fetchBankQuote(INDUSIND_SOURCE, BENCHMARK_RATE, htmlDeps(INDUSIND_HTML));
    expect(quote.quoted_rate).toBe(98.19);
    expect(quote.published_at).toBe("2026-12-11");
    expect(quote.amount_tier.max).toBeCloseTo((25_000 * 91.44) / 98.19, 6);
  });

  it("Indian Overseas Bank: dot-separated date and time", async () => {
    const quote = await fetchBankQuote(IOB_SOURCE, BENCHMARK_RATE, htmlDeps(IOB_HTML));
    expect(quote.quoted_rate).toBe(99.24);
    expect(quote.published_at).toBe("2026-12-11T10:20:00+05:30");
    expect(quote.amount_tier.max).toBeNull();
  });

  it("Bank of Baroda: TT buy is the third column, time printed before the date", async () => {
    const quote = await fetchBankQuote(BOB_SOURCE, BENCHMARK_RATE, htmlDeps(BOB_HTML));
    expect(quote.quoted_rate).toBe(99.01);
    expect(quote.published_at).toBe("2026-12-11T09:00:00+05:30");
  });

  it("Bank of Baroda: refuses to guess if the column order changes", async () => {
    const reordered = BOB_HTML.replace("<th>TTSell</th><th>BillSell</th><th>TTBuy</th>", "<th>TTBuy</th><th>TTSell</th><th>BillSell</th>");
    await expect(fetchBankQuote(BOB_SOURCE, BENCHMARK_RATE, htmlDeps(reordered))).rejects.toThrow();
  });

  it("PNB (PDF): first number in the EUR row, date with no space before PM", async () => {
    const quote = await fetchBankQuote(PNB_SOURCE, BENCHMARK_RATE, pdfDeps(PNB_PDF_TEXT));
    expect(quote.quoted_rate).toBe(99.32);
    expect(quote.published_at).toBe("2026-12-11T16:00:00+05:30");
    expect(quote.provenance).toBe("official_document");
  });

  it("a bank that doesn't publish its inward fee gets flat_fee null, not a claimed zero", async () => {
    const quote = await fetchBankQuote(IOB_SOURCE, BENCHMARK_RATE, htmlDeps(IOB_HTML));
    expect(quote.flat_fee).toBeNull();
  });

  it("throws when a USD-capped source can't find its USD rate, rather than dropping the cap", async () => {
    const noUsd = ICICI_HTML.replace(/<tr><td>United States Dollar[^\n]*<\/tr>/, "");
    await expect(fetchBankQuote(ICICI_SOURCE, BENCHMARK_RATE, htmlDeps(noUsd))).rejects.toThrow();
  });
});

const CANARA_HTML = `
<p>CANARA BANK</p><p>TREASURY WING, MUMBAI - 400 051</p><p>TREASURY: FOREX-RATEX</p>
<p>DATE : 11/Dec/26</p>
<p>Rates quoted are in Rupees for one unit of Foreign Currency except for JPY which is quoted for 100 units.</p>
<table>
  <tr><th colspan="2">SELLING RATES</th><th colspan="2">BUYING RATES</th></tr>
  <tr><th>CURRENCY</th><th>TT/DDS</th><th>BILL</th><th>TT/CHQ</th><th>BILL</th></tr>
  <tr><td>USD/INR</td><td>93.1100</td><td>93.2950</td><td>92.3525</td><td>92.2900</td></tr>
  <tr><td>EUR/INR</td><td>100.5375</td><td>100.7375</td><td>99.1125</td><td>99.0425</td></tr>
</table>`;

describe("Canara Bank", () => {
  it("reads TT/CHQ buying, the third column after the two selling columns", async () => {
    const quote = await fetchBankQuote(CANARA_SOURCE, BENCHMARK_RATE, htmlDeps(CANARA_HTML));
    expect(quote.provider_id).toBe("canara");
    expect(quote.quoted_rate).toBe(99.1125);
  });

  it("parses a month-name date with a two-digit year", async () => {
    const quote = await fetchBankQuote(CANARA_SOURCE, BENCHMARK_RATE, htmlDeps(CANARA_HTML));
    expect(quote.published_at).toBe("2026-12-11");
  });

  it("refuses to guess if the selling/buying column order changes", async () => {
    const swapped = CANARA_HTML.replace("<th>TT/DDS</th><th>BILL</th><th>TT/CHQ</th>", "<th>TT/CHQ</th><th>BILL</th><th>TT/DDS</th>");
    await expect(fetchBankQuote(CANARA_SOURCE, BENCHMARK_RATE, htmlDeps(swapped))).rejects.toThrow();
  });
});

describe("BANK_SOURCES", () => {
  it("lists every supported bank exactly once", () => {
    const ids = BANK_SOURCES.map((s: RateSource) => s.bankId);
    expect(ids).toEqual(["hdfc", "sbi", "icici", "indusind", "iob", "bob", "pnb", "canara"]);
  });
});

describe("identity checks", () => {
  it("a captcha page in place of Bank of Baroda's rates is rejected as identity_missing", async () => {
    const captcha = "<html><body>FortiADC captcha</body></html>";
    await expect(fetchBankQuote(BOB_SOURCE, BENCHMARK_RATE, htmlDeps(captcha))).rejects.toMatchObject({
      kind: "identity_missing",
    });
    await expect(fetchBankQuote(BOB_SOURCE, BENCHMARK_RATE, htmlDeps(captcha))).rejects.toBeInstanceOf(
      SourceFetchError
    );
  });

  it("every bank source lists its own host and an identity marker", () => {
    for (const s of BANK_SOURCES) {
      expect(s.allowedHosts).toContain(new URL(s.url).hostname);
      expect(s.identity).toBeInstanceOf(RegExp);
    }
  });
});
