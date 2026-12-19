import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Not project source: the design mockup (with vendored React) and the
    // bundled worker output of `npm run build:worker`.
    "Design/**",
    "dist/**",
    // Playwright output (test data, results, HTML report).
    "e2e/.data/**",
    "e2e/.results/**",
    "e2e/.report/**",
  ]),
]);

export default eslintConfig;
