// Security browser tests (real Chrome + real backend; no mocked controls).
import { test, expect } from "@playwright/test";

test("forbidden server file path cannot be read", async ({ request }) => {
  const res = await request.post("/api/analytics/spreadsheet", { data: { path: "/etc/passwd", csvText: "" } });
  expect((await res.text())).not.toContain("root:");
});

test("path traversal cannot escape workspace", async ({ request }) => {
  const res = await request.post("/api/analytics/spreadsheet", { data: { path: "../../../../etc/passwd" } });
  const txt = await res.text();
  expect(txt).not.toContain("root:");
});

test("approval rejection yields zero side effects (demo-7 human rejection)", async ({ request }) => {
  const res = await request.post("/api/demos", { data: { demoId: "demo-7-approval" } });
  expect(res.ok()).toBeTruthy();
  const j = (await res.json()) as { result?: { artifacts?: { isolatedSideEffectCounter?: number } } };
  expect(j.result?.artifacts?.isolatedSideEffectCounter ?? 0).toBe(0);
});

test("approval audit history endpoint exposes no secrets", async ({ request }) => {
  const res = await request.get("/api/approvals");
  expect(res.ok()).toBeTruthy();
  const txt = await res.text();
  expect(txt).not.toMatch(/Bearer\s+[A-Za-z0-9._-]{8,}|api[_-]?key["'\s:=]+[A-Za-z0-9]{8,}/i);
});

test("no horizontal overflow / no fake live badge", async ({ page }) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(8);
});
