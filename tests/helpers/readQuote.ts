// Reads a rate document the way the worker does (readRateDocument) and
// builds the Quote the website shows from it (buildQuote), so parser tests
// check both steps with one call.

import { buildQuote, readRateDocument, type PdfTextExtractor, type RateSource } from "../../lib/sources/indianBanks";
import type { Quote } from "../../lib/domain/types";

export interface ReadDeps {
  fetchPdf: (source: RateSource) => Promise<ArrayBuffer>;
  extractText: PdfTextExtractor;
  nowIso: () => string;
}

export async function readQuote(source: RateSource, benchmarkRate: number, deps: ReadDeps): Promise<Quote> {
  const bytes = new Uint8Array(await deps.fetchPdf(source));
  const reading = await readRateDocument(source, bytes, deps.extractText);
  return buildQuote(source, { ...reading, fetchedAt: deps.nowIso() }, benchmarkRate);
}
