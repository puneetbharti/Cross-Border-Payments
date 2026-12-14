// Phone-sized screen (the "mobile" project).

import { expect, test } from "@playwright/test";
import { waitForRoutes } from "./helpers";

test("fits the screen and the calculator works", async ({ page }) => {
  await page.goto("/");
  await waitForRoutes(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  const response = page.waitForResponse((r) => r.url().includes("/api/compare?amount=5000"));
  await page.getByLabel("Amount to send in euros").fill("5000");
  await response;
  await expect(page.getByRole("button", { name: /You send/ })).toContainText("€5,000");
  await expect(page.locator("button.route").first()).toBeVisible();
});
