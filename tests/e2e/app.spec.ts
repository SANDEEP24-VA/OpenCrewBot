import { test, expect } from "@playwright/test";

test("T1: application startup renders and bootstrap API returns 9 agents + 4 rooms", async ({ page, request }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const res = await page.goto("/", { waitUntil: "domcontentloaded" });
  expect(res?.status()).toBeLessThan(400);
  await expect(page.locator("body")).toBeVisible();
  const bootstrap = await request.get("/api/bootstrap");
  expect(bootstrap.ok()).toBeTruthy();
  const data = (await bootstrap.json()) as { bots: unknown[]; rooms: unknown[] };
  expect(data.bots.length).toBeGreaterThanOrEqual(9);
  expect(data.rooms.length).toBeGreaterThanOrEqual(4);
  expect(errors, `no major JS errors, got: ${errors.join("; ")}`).toEqual([]);
});

test("T3: collaboration rooms visible; Operations Console opens", async ({ page }) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  // at least one room rendered
  await expect(page.locator("body")).toContainText(/Executive War Room|Market & Growth Studio|Engineering & GitHub Lab|Analytics & Operations Hub/i, { timeout: 15_000 });
  // navigate to console
  const btn = page.getByRole("button", { name: /Operations Console/i });
  await btn.click();
  await expect(page.locator("body")).toContainText(/Back to Chat|Executions|Approval/i, { timeout: 10_000 });
});

test("T11: responsive narrow viewport has no horizontal body overflow", async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 800 });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(800);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(8);
});
