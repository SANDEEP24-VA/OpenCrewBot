import { test, expect } from "@playwright/test";

// Real UN-NARRATED screen capture of actual application behavior in a controlled
// local environment. NOT a fabricated narrated walkthrough. See docs/submission/FINAL_VIDEO_SCRIPT.md.
// Produces test-results/<...>/video.webm (PW_VIDEO=on via `pnpm test:video`).
test("demo video capture: actual app startup + operations console + demos + integrations", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(800);
  await expect(page.locator("body")).toBeVisible();

  // Agent workspace / 9 agents
  await expect(page.locator("body")).toContainText(/OpenCrewBot|Atlas/i, { timeout: 10_000 });
  await page.waitForTimeout(800);

  // Operations Console
  const consoleBtn = page.getByRole("button", { name: /Operations Console/i });
  if (await consoleBtn.count()) { await consoleBtn.click(); await page.waitForTimeout(1000); }

  // Approval Centre tab
  const approvals = page.getByRole("button", { name: /Approval Centre/i });
  if (await approvals.count()) { await approvals.click(); await page.waitForTimeout(1000); }

  // Integrations tab (honest live/unconfigured states)
  const integrations = page.getByRole("button", { name: /Integrations & Analytics/i });
  if (await integrations.count()) { await integrations.click(); await page.waitForTimeout(1000); }

  // Schedules tab
  const schedules = page.getByRole("button", { name: /^Schedules$/i });
  if (await schedules.count()) { await schedules.click(); await page.waitForTimeout(1000); }

  // Business demos tab
  const demos = page.getByRole("button", { name: /Business Demos/i });
  if (await demos.count()) { await demos.click(); await page.waitForTimeout(1000); }

  await expect(page.locator("body")).toContainText(/OpenCrewBot|Executions|Approval|Back to Chat|Atlas/i, { timeout: 10_000 });
  await page.waitForTimeout(800);
});
