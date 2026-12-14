import fs from "fs";
import path from "path";

// The website only reads what the worker stored: no visitor request may
// ever download from a bank (spec §2 goal 1).
const ROOT = path.resolve(__dirname, "../..");
const FORBIDDEN = /lib\/fetch\/|(^|\/)worker\/|^pdf-parse$|rateService|rateCollector|providerQuotes/;

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return files(p);
    return /\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
}

function importsOf(file: string): string[] {
  const src = fs.readFileSync(file, "utf8");
  return [...src.matchAll(/(?:import|export)[^"']*?from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1] ?? m[2]);
}

describe("website boundary", () => {
  it("the website never imports download or worker code", () => {
    const offending = [...files(path.join(ROOT, "app")), ...files(path.join(ROOT, "lib/read"))].flatMap((f) =>
      importsOf(f)
        .filter((spec) => FORBIDDEN.test(spec))
        .map((spec) => `${path.relative(ROOT, f)} → ${spec}`)
    );
    expect(offending).toEqual([]);
  });

  it("instrumentation.ts and banks.json are gone", () => {
    expect(fs.existsSync(path.join(ROOT, "instrumentation.ts"))).toBe(false);
    expect(fs.existsSync(path.join(ROOT, "banks.json"))).toBe(false);
  });
});
