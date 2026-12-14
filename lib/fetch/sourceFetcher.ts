// The production fetcher for bank rate sources: every download goes
// through downloadSource's checks. One robots.txt cache per process.

import type { PdfFetchLike } from "../pdfRateWorker";
import { downloadSource } from "./download";
import { createRobotsCache } from "./robots";
import { buildUserAgent } from "./secureFetch";

const robots = createRobotsCache();

export const secureSourceFetch: PdfFetchLike = async (source) => {
  const doc = await downloadSource(source, {
    userAgent: buildUserAgent(process.env.WORKER_CONTACT_URL),
    robots,
    nowMs: Date.now,
  });
  // A fresh ArrayBuffer: pdf-parse takes ownership of what it's given.
  return doc.bytes.slice().buffer;
};
