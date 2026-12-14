import { SourceFetchError } from "../../lib/fetch/errors";
import { checkFileType, checkIdentity, hasPdfSignature, sha256Hex } from "../../lib/fetch/verify";

const bytes = (s: string) => new TextEncoder().encode(s);

function kindOf(fn: () => void): string | null {
  try {
    fn();
    return null;
  } catch (err) {
    expect(err).toBeInstanceOf(SourceFetchError);
    return (err as SourceFetchError).kind;
  }
}

describe("verify", () => {
  it("accepts a PDF by its magic bytes whatever the content type", () => {
    expect(kindOf(() => checkFileType(bytes("%PDF-1.7\n..."), "pdf", "application/octet-stream"))).toBeNull();
  });

  it("rejects an HTML error page delivered instead of a PDF", () => {
    expect(kindOf(() => checkFileType(bytes("<!DOCTYPE html><html>Not found</html>"), "pdf", "application/pdf"))).toBe(
      "wrong_file_type"
    );
  });

  it("accepts HTML with leading blank lines (IOB, Canara)", () => {
    const page = bytes("\n\n\n\n\n<!DOCTYPE html><html><body>rates</body></html>");
    expect(kindOf(() => checkFileType(page, "html", "text/html;charset=UTF-8"))).toBeNull();
  });

  it("rejects HTML served with a non-HTML content type", () => {
    expect(kindOf(() => checkFileType(bytes("<html></html>"), "html", "application/json"))).toBe("wrong_file_type");
    expect(kindOf(() => checkFileType(bytes("<html></html>"), "html", null))).toBe("wrong_file_type");
    expect(kindOf(() => checkFileType(bytes('{"rates": []}'), "html", "text/html"))).toBe("wrong_file_type");
  });

  it("sha256Hex is the standard digest", () => {
    expect(sha256Hex(bytes("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("checkIdentity rejects a captcha page", () => {
    expect(kindOf(() => checkIdentity("FortiADC captcha | Please verify you are human", /Bank of Baroda/i))).toBe(
      "identity_missing"
    );
    expect(kindOf(() => checkIdentity("Bank of Baroda | Card Rates", /Bank of Baroda/i))).toBeNull();
  });

  it("detects a signature dictionary", () => {
    expect(hasPdfSignature(bytes("%PDF-1.7 ... /ByteRange [0 10 20 30] /Type /Sig ..."))).toBe(true);
    expect(hasPdfSignature(bytes("%PDF-1.7 plain document"))).toBe(false);
  });

  it("xml must be served as XML and start with an XML declaration or envelope", () => {
    expect(kindOf(() => checkFileType(bytes("<?xml version='1.0'?><x/>"), "xml", "text/xml"))).toBeNull();
    expect(kindOf(() => checkFileType(bytes("\n  <gesmes:Envelope>"), "xml", "application/xml; charset=utf-8"))).toBeNull();
    expect(kindOf(() => checkFileType(bytes("<html>"), "xml", "text/html"))).toBe("wrong_file_type");
    expect(kindOf(() => checkFileType(bytes("{}"), "xml", "text/xml"))).toBe("wrong_file_type");
  });
});
