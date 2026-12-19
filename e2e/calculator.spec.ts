// Calculator behaviour, checked against the site's own /api/compare. These
// hold for any data, so they also run against a deployment (E2E_BASE_URL).

import { expect, test } from "@playwright/test";
import { amountsOnScreen, getJson, inr0, NAMES, shown, waitForRoutes, type CompareResponse } from "./helpers";

// Deutsche Bank (the default sender): 1.5 ‰, min €10, plus €1.55.
const deutscheBankFee = (a: number) => Math.max(a * 0.0015, 10) + 1.55;
// KBC: free up to €1,500, then 0.121 % (min €9.68, max €145.20).
const kbcFee = (a: number) => (a <= 1500 ? 0 : Math.min(Math.max(a * 0.00121, 9.68), 145.2));
// Estimated deduction by intermediary banks on every EUR bank wire.
const INTERMEDIARY = 18.15;
// Wise (sample): 0.619% fee, then it converts at the reference rate itself.
const wiseFee = (a: number) => a * 0.00619;

const amountInput = (page: import("@playwright/test").Page) => page.getByLabel("Amount to send in euros");

async function chooseSender(page: import("@playwright/test").Page, id: string, label: RegExp) {
  await page.getByRole("button", { name: /Sending from/ }).click();
  await page.getByLabel("More sending options").selectOption(id);
  await expect(page.getByRole("button", { name: /Sending from/ })).toContainText(label);
}

async function typeAmount(page: import("@playwright/test").Page, text: string, apiAmount: string) {
  await page.getByRole("button", { name: /You send/ }).click();
  const response = page.waitForResponse((r) => r.url().includes(`/api/compare?amount=${apiAmount}`));
  await amountInput(page).fill(text);
  await response;
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await waitForRoutes(page);
});

test("shows one route per bank with a rate, best first", async ({ page }) => {
  const api = await getJson<CompareResponse>(page, "/api/compare?amount=1000");
  const rows = await page.locator("button.route").allInnerTexts();
  expect(rows).toHaveLength(shown(api).length);
  for (const r of shown(api)) expect(rows.some((row) => row.startsWith(NAMES[r.provider_id]))).toBe(true);

  const amounts = rows.map((row) => Number(row.match(/₹([\d,]+)/)![1].replace(/,/g, "")));
  expect([...amounts].sort((a, b) => b - a)).toEqual(amounts);
  await expect(page.locator("button.route").first()).toContainText("Best");
  for (const row of rows.slice(1)) expect(row).not.toContain("Best");
});

test("shows only banks: no interbank or ECB reference rate on the page", async ({ page }) => {
  await page.locator("#history").scrollIntoViewIfNeeded();
  await expect(page.getByRole("img", { name: /Rupees per euro over the last/ })).toBeVisible();
  const text = await page.locator("body").innerText();
  expect(text).not.toMatch(/interbank|mid-market|frankfurter|ECB/i);
});

test("default sender: each bank's amount is (amount − Deutsche Bank fee − intermediaries) × the bank's rate", async ({ page }) => {
  const api = await getJson<CompareResponse>(page, "/api/compare?amount=1000");
  const onScreen = await amountsOnScreen(page);
  for (const r of shown(api)) {
    const net = 1000 - deutscheBankFee(1000) - INTERMEDIARY - parseFloat(r.fee_from_currency ?? "0");
    expect(onScreen[r.provider_id], NAMES[r.provider_id]).toBe(inr0(net * r.effective_rate!));
  }
});

test("a sender with no fee: only the intermediary estimate comes off what the API says arrives", async ({ page }) => {
  await chooseSender(page, "kbc", /KBC/);
  const api = await getJson<CompareResponse>(page, "/api/compare?amount=1000");
  const onScreen = await amountsOnScreen(page);
  for (const r of shown(api)) {
    const expected = parseFloat(r.amount_received!) - INTERMEDIARY * r.effective_rate!;
    expect(onScreen[r.provider_id], NAMES[r.provider_id]).toBe(inr0(expected));
  }
});

test("Wise converts to rupees itself: the same amount arrives at every bank", async ({ page }) => {
  await chooseSender(page, "wise", /Wise/);
  const api = await getJson<CompareResponse>(page, "/api/compare?amount=1000");
  const onScreen = await amountsOnScreen(page);
  const expected = inr0((1000 - wiseFee(1000)) * api.benchmark.rate);
  for (const r of shown(api)) expect(onScreen[r.provider_id], NAMES[r.provider_id]).toBe(expected);
  await expect(page.locator("button.route").first()).toContainText("Paid out in rupees by Wise");
  await expect(page.locator("#calc table")).toContainText("no conversion");
  await expect(page.locator("#calc table")).not.toContainText("Intermediary banks");
});

test("a bank wire shows the intermediary banks' estimated deduction", async ({ page }) => {
  await expect(page.locator("button.route").first()).toContainText("Bank wire in euros, converted by the bank in India");
  await expect(page.locator("#calc table")).toContainText("Intermediary banks");
  await expect(page.locator("#calc table")).toContainText("−€18.15");
});

test("typing an amount recalculates every route", async ({ page }) => {
  await chooseSender(page, "kbc", /KBC/);
  await typeAmount(page, "2500", "2500");
  await expect(page.getByRole("button", { name: /You send/ })).toContainText("€2,500");
  const api = await getJson<CompareResponse>(page, "/api/compare?amount=2500");
  await expect(async () => {
    const onScreen = await amountsOnScreen(page);
    for (const r of shown(api)) {
      const net = 2500 - kbcFee(2500) - INTERMEDIARY - parseFloat(r.fee_from_currency ?? "0");
      expect(onScreen[r.provider_id], NAMES[r.provider_id]).toBe(inr0(net * r.effective_rate!));
    }
  }).toPass({ timeout: 5_000 });
});

test("amount buttons set the amount", async ({ page }) => {
  const response = page.waitForResponse((r) => r.url().includes("/api/compare?amount=25000"));
  await page.getByRole("button", { name: "€25,000", exact: true }).click();
  await response;
  await expect(page.getByRole("button", { name: /You send/ })).toContainText("€25,000");
  await expect(page.locator("#compare h2")).toContainText("€25,000");
});

test("decimal amounts with thousands separators are understood", async ({ page }) => {
  await typeAmount(page, "1,250.50", "1250.5");
  await expect(page.getByRole("button", { name: /You send/ })).toContainText("€1,251");
});

test("input that is not a positive amount is ignored without an error", async ({ page }) => {
  const calls: string[] = [];
  page.on("request", (r) => r.url().includes("/api/compare") && calls.push(r.url()));
  await page.getByRole("button", { name: /You send/ }).click();
  for (const bad of ["abc", "0", ""]) {
    await amountInput(page).fill(bad);
    await page.waitForTimeout(600); // the page waits 350 ms before asking
  }
  expect(calls).toEqual([]);
  await expect(page.getByRole("button", { name: /You send/ })).toContainText("€1,000");
  await expect(page.locator("#calc")).not.toContainText(/Something went wrong|Network error|must be a positive/);
});

test("banks over their limit are listed with the reason, not as an error", async ({ page }) => {
  await typeAmount(page, "1000000", "1000000");
  const api = await getJson<CompareResponse>(page, "/api/compare?amount=1000000");
  const excluded = api.results.filter((r) => r.excluded_reason !== null);
  for (const r of excluded) await expect(page.locator("#calc")).toContainText(`${NAMES[r.provider_id]}: ${r.excluded_reason}`);
  await expect(page.locator("button.route")).toHaveCount(shown(api).length);
});

test("banks without a usable rate are listed under 'Temporarily unavailable'", async ({ page }) => {
  const api = await getJson<CompareResponse>(page, "/api/compare?amount=1000");
  test.skip(api.unavailable.length === 0, "every bank has a rate right now");
  const block = page.getByText("Temporarily unavailable").locator("..");
  for (const u of api.unavailable) await expect(block).toContainText(`${NAMES[u.bankId]}: ${u.reason}`);
});

test("sample senders are marked as samples", async ({ page }) => {
  await chooseSender(page, "wise", /Wise/);
  await expect(page.locator("#calc")).toContainText("Wise (sample)");
});

test("choosing the receiving bank selects its route", async ({ page }) => {
  const api = await getJson<CompareResponse>(page, "/api/compare?amount=1000");
  const last = shown(api).at(-1)!;
  await page.getByRole("button", { name: /Arriving at/ }).click();
  await page.locator("#calc .chip", { hasText: NAMES[last.provider_id] }).click();
  await expect(page.getByRole("button", { name: /Arriving at/ })).toContainText(NAMES[last.provider_id]);
  await expect(page.locator("button.route[aria-pressed=true]")).toContainText(NAMES[last.provider_id]);
});

test("the rate-history chart is drawn", async ({ page }) => {
  await page.locator("#history").scrollIntoViewIfNeeded();
  await expect(page.getByRole("img", { name: /Rupees per euro over the last/ })).toBeVisible();
});

test("no console errors or failed requests while using the page", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
  page.on("response", (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
  await page.reload();
  await waitForRoutes(page);
  await chooseSender(page, "kbc", /KBC/);
  await typeAmount(page, "5000", "5000");
  await page.locator("#history").scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  expect(problems).toEqual([]);
});

test.describe("API", () => {
  test("/api/compare rejects a negative amount", async ({ request }) => {
    expect((await request.get("/api/compare?amount=-1")).status()).toBe(400);
  });

  test("/api/status has a recent worker heartbeat and no file paths", async ({ request }) => {
    const res = await request.get("/api/status");
    expect(res.headers()["cache-control"]).toContain("no-store");
    const status = await res.json();
    expect(status.heartbeat?.ageSeconds).toBeLessThan(180);
    expect(JSON.stringify(status)).not.toMatch(/\/(app|data|documents|home|Users|tmp)\//);
  });
});

test("carries the RemitRank brand, with no placeholders left", async ({ page }) => {
  await expect(page).toHaveTitle(/^RemitRank/);
  await expect(page.locator("nav")).toContainText("RemitRank");
  await expect(page.locator("footer")).toContainText(/© \d{4} RemitRank/);
  expect(await page.locator("body").innerText()).not.toMatch(/\[Brand name\]|\[Year\]/);
});
