import fs from "fs";
import path from "path";
import type { Page } from "@playwright/test";
import type { Seeded } from "./fixtures/seed";

// Set E2E_BASE_URL to test a deployment instead of the local seeded build.
export const remoteUrl = process.env.E2E_BASE_URL?.replace(/\/$/, "");
export const isRemote = Boolean(remoteUrl);
export const LOCAL_PORT = 3100;
export const EMPTY_PORT = 3101;
export const baseUrl = remoteUrl ?? `http://127.0.0.1:${LOCAL_PORT}`;

export const NAMES: Record<string, string> = {
  hdfc: "HDFC",
  sbi: "SBI",
  icici: "ICICI",
  indusind: "IndusInd",
  iob: "Indian Overseas Bank",
  bob: "Bank of Baroda",
  pnb: "PNB",
  canara: "Canara Bank",
};

// Same rounding and Indian digit grouping as the page.
export const inr0 = (n: number) => "₹" + Math.round(Math.abs(n)).toLocaleString("en-IN");

export interface CompareResult {
  provider_id: string;
  excluded_reason: string | null;
  effective_rate: number | null;
  amount_received: string | null;
  fee_from_currency: string | null;
}
export interface CompareResponse {
  benchmark: { rate: number; asOf: string; overdue: boolean };
  amount: number;
  results: CompareResult[];
  unavailable: { bankId: string; reason: string }[];
}

export async function getJson<T>(page: Page, apiPath: string): Promise<T> {
  const res = await page.request.get(apiPath);
  if (!res.ok()) throw new Error(`${apiPath} → HTTP ${res.status()}`);
  return (await res.json()) as T;
}

export const shown = (c: CompareResponse) => c.results.filter((r) => r.excluded_reason === null && r.effective_rate !== null);

export function seeded(): Seeded {
  return JSON.parse(fs.readFileSync(path.join(__dirname, ".data", "seeded.json"), "utf8")) as Seeded;
}

// Waits until the page has drawn the routes for the current amount.
export async function waitForRoutes(page: Page) {
  await page.locator("button.route").first().waitFor({ timeout: 20_000 });
}

export async function amountsOnScreen(page: Page): Promise<Record<string, string>> {
  const rows = await page.locator("button.route").allInnerTexts();
  const out: Record<string, string> = {};
  for (const row of rows) {
    const id = Object.keys(NAMES).find((k) => row.startsWith(NAMES[k]));
    const amount = row.match(/₹[\d,]+/)?.[0];
    if (id && amount) out[id] = amount;
  }
  return out;
}
