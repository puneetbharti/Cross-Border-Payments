// Turns a downloaded file into text the per-bank parsers read.

import { PDFParse } from "pdf-parse";

const ENTITIES: Record<string, string> = { amp: "&", nbsp: " ", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'" };

// Reduces an HTML page to text with every tag boundary turned into " | ",
// so table cells stay distinguishable: "<td>EUR</td><td>99.24</td>" becomes
// "EUR | 99.24".
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " | ")
    .replace(/&(#\d+|#x[\da-f]+|[a-z]+);/gi, (m, name: string) => {
      if (name.startsWith("#x") || name.startsWith("#X")) return String.fromCharCode(parseInt(name.slice(2), 16));
      if (name.startsWith("#") && name !== "#39") return String.fromCharCode(Number(name.slice(1)));
      return ENTITIES[name.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, " ")
    .replace(/(\s*\|\s*)+/g, " | ");
}

export const extractPdfText = async (data: ArrayBuffer): Promise<string> => {
  const parser = new PDFParse({ data });
  try {
    const result = await parser.getText();
    return result.text;
  } finally {
    await parser.destroy();
  }
};
