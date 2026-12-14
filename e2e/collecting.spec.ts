// Before the worker has written anything (local mode only): a server whose
// data folder is empty must say rates are being collected, never error.

import { expect, test } from "@playwright/test";
import { EMPTY_PORT } from "./helpers";

const EMPTY = `http://127.0.0.1:${EMPTY_PORT}`;

test.describe("no data yet @local", () => {
  test("the page says rates are being collected", async ({ page }) => {
    await page.goto(EMPTY + "/");
    await expect(page.getByText("Rates are being collected. Please check back in a few minutes.")).toBeVisible();
    await expect(page.locator("button.route")).toHaveCount(0);
    await expect(page.locator("#calc")).not.toContainText(/Something went wrong|Network error/);
  });

  test("every API answers its 'collecting' state", async ({ request }) => {
    const compare = await request.get(EMPTY + "/api/compare?amount=1000");
    expect(compare.status()).toBe(503);
    expect(await compare.json()).toMatchObject({ error: "collecting" });
    expect(await (await request.get(EMPTY + "/api/status")).json()).toEqual({ heartbeat: null, sources: [] });
    expect(await (await request.get(EMPTY + "/api/history?days=7")).json()).toMatchObject({ benchmark: [], banks: {} });
  });
});
