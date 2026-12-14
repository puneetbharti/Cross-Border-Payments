// Checks on a downloaded file before anything is read out of it: is it
// really the kind of file we asked for, is it really from this bank, and
// its fingerprint for the record.

import { createHash } from "node:crypto";
import { SourceFetchError } from "./errors";

export const MAX_BYTES = { pdf: 10 * 1024 * 1024, html: 5 * 1024 * 1024, xml: 2 * 1024 * 1024 } as const;

const PDF_MAGIC = "%PDF-";
const HTML_SNIFF_BYTES = 64 * 1024;

export type FileFormat = keyof typeof MAX_BYTES;

export function checkFileType(bytes: Uint8Array, format: FileFormat, contentType: string | null): void {
  if (format === "xml") {
    if (!contentType || !/^(text|application)\/xml/i.test(contentType.trim())) {
      throw new SourceFetchError("wrong_file_type", `expected XML, got ${contentType ?? "no content type"}`);
    }
    const head = new TextDecoder().decode(bytes.subarray(0, 1024)).trimStart();
    if (!head.startsWith("<?xml") && !head.startsWith("<gesmes:Envelope")) {
      throw new SourceFetchError("wrong_file_type", "expected an XML document");
    }
    return;
  }
  if (format === "pdf") {
    // Banks mislabel PDFs (octet-stream etc.), so only the bytes count.
    const head = new TextDecoder("latin1").decode(bytes.subarray(0, PDF_MAGIC.length));
    if (head !== PDF_MAGIC) throw new SourceFetchError("wrong_file_type", "expected a PDF, got something else");
    return;
  }
  if (!contentType || !/^text\/html/i.test(contentType.trim())) {
    throw new SourceFetchError("wrong_file_type", `expected text/html, got ${contentType ?? "no content type"}`);
  }
  const head = new TextDecoder().decode(bytes.subarray(0, HTML_SNIFF_BYTES));
  if (!/<html/i.test(head)) throw new SourceFetchError("wrong_file_type", "expected an HTML page, found no <html>");
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

// The bank's own name must appear in the text, so a login page, captcha or
// someone else's document is rejected.
export function checkIdentity(text: string, marker: RegExp): void {
  if (!marker.test(text)) {
    throw new SourceFetchError("identity_missing", `expected text matching ${marker} was not found`);
  }
}

// Informational only: validating signatures is out of scope.
export function hasPdfSignature(bytes: Uint8Array): boolean {
  const text = new TextDecoder("latin1").decode(bytes);
  return text.includes("/ByteRange") && text.includes("/Sig");
}
