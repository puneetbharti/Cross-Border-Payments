// Exact values against the seeded database (local mode only).

import { expect, test } from "@playwright/test";
import { BANK_RATES, ECB_RATE, ICICI_USD_RATE } from "./fixtures/seed";
import { amountsOnScreen, getJson, inr0, NAMES, seeded, waitForRoutes, type CompareResponse } from "./helpers";

test.describe("seeded data @local", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await waitForRoutes(page);
  });

  test("shows the five fresh banks in order of what arrives", async ({ page }) => {
    const rows = await page.locator("button.route").allInnerTexts();
    expect(rows.map((r) => r.split("\n")[0].split(" live")[0].trim())).toEqual(
      ["iob", "canara", "pnb", "hdfc", "icici"].map((id) => NAMES[id])
    );
  });

  test("the chart legend lists only banks (SBI's 10-day-old rate is history too)", async ({ page }) => {
    await page.locator("#history").scrollIntoViewIfNeeded();
    await expect(page.getByRole("img", { name: /Rupees per euro over the last/ })).toBeVisible();
    const legend = page.locator("#history button[aria-pressed]").filter({ hasNotText: /^Last \d+ days$/ });
    await expect(legend).toHaveText(["HDFC", "SBI", "ICICI", "Indian Overseas Bank", "PNB", "Canara Bank"]);
  });

  test("€1,000 from KBC (no fee) arrives as (1,000 − €18.15 intermediaries) × each bank's rate", async ({ page }) => {
    await page.getByRole("button", { name: /Sending from/ }).click();
    await page.getByLabel("More sending options").selectOption("kbc");
    const onScreen = await amountsOnScreen(page);
    for (const [id, rate] of Object.entries(BANK_RATES)) expect(onScreen[id], NAMES[id]).toBe(inr0((1000 - 18.15) * rate));
  });

  test("€1,000 through Wise arrives as (1,000 − €6.19) × the reference rate, whichever the bank", async ({ page }) => {
    await page.getByRole("button", { name: /Sending from/ }).click();
    await page.getByLabel("More sending options").selectOption("wise");
    const onScreen = await amountsOnScreen(page);
    for (const id of Object.keys(BANK_RATES)) expect(onScreen[id], NAMES[id]).toBe(inr0((1000 - 6.19) * ECB_RATE));
  });

  test("explains why SBI, Bank of Baroda and IndusInd are not shown", async ({ page }) => {
    const { unavailable } = seeded();
    const block = page.getByText("Temporarily unavailable").locator("..");
    await expect(block).toContainText(`SBI: ${unavailable.sbi}`);
    await expect(block).toContainText(`Bank of Baroda: ${unavailable.bob}`);
    await expect(block).toContainText(`IndusInd: ${unavailable.indusind}`);
  });

  test("ICICI is capped at USD 25,000 at the stored USD rate", async ({ page }) => {
    const capEur = (25_000 * ICICI_USD_RATE) / BANK_RATES.icici; // 23,299.95
    const under = await getJson<CompareResponse>(page, `/api/compare?amount=${Math.floor(capEur)}`);
    expect(under.results.find((r) => r.provider_id === "icici")?.excluded_reason).toBeNull();
    const over = await getJson<CompareResponse>(page, `/api/compare?amount=${Math.ceil(capEur) + 1}`);
    expect(over.results.find((r) => r.provider_id === "icici")?.excluded_reason).toBe(`maximum transfer: ${capEur.toFixed(2)} EUR`);
  });

  test("/api/status reports each source and hides file paths", async ({ request }) => {
    const status = await (await request.get("/api/status")).json();
    const byId = Object.fromEntries(status.sources.map((s: { sourceId: string }) => [s.sourceId, s]));
    expect(status.heartbeat.version).toBe("e2e");
    expect(byId.bob).toMatchObject({ blocked: true, consecutiveFailures: 3, lastOutcome: "blocked_robots" });
    expect(byId.indusind.lastError).toBe("EACCES: permission denied, open '<path>'");
    expect(byId.hdfc).toMatchObject({ lastOutcome: "ok", latestRateDate: seeded().today, consecutiveFailures: 0 });
    expect(byId.ecb.latestRateDate).toBe(seeded().ecbDate);
  });

  test("/api/history returns the stored ECB days and today's bank rates", async ({ request }) => {
    const history = await (await request.get("/api/history?days=30")).json();
    expect(history.benchmark.at(-1)).toEqual({ date: seeded().ecbDate, rate: ECB_RATE });
    expect(history.benchmark).toHaveLength(5);
    expect(history.banks.iob).toEqual([{ date: seeded().today, rate: BANK_RATES.iob }]);
  });
});
