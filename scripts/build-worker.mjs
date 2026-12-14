// Bundles the worker and its commands into dist/*.mjs. The app's
// TypeScript uses extensionless imports and the @/ alias, which plain Node
// can't run; native and PDF modules stay external.
import { build } from "esbuild";

await build({
  entryPoints: {
    worker: "worker/index.ts",
    healthcheck: "worker/healthcheck.ts",
    "release-reading": "scripts/release-reading.ts",
  },
  outdir: "dist",
  outExtension: { ".js": ".mjs" },
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: ["better-sqlite3", "pdf-parse"],
  banner: { js: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);" },
  logLevel: "info",
});
