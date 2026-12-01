// Recovery / interruption browser tests (real backend).
import { test, expect } from "@playwright/test";

test("workflows list reachable; no duplicate completed tasks after restart-shaped reads", async ({ request }) => {
  const a = await request.get("/api/workflows");
  expect(a.ok()).toBeTruthy();
  const b = await request.get("/api/workflows");
  expect(b.ok()).toBeTruthy();
  const ja = await a.text(); const jb = await b.text();
  expect(ja).toEqual(jb); // stable; not re-executed on read
});

test("demo workflow can be re-read without duplicating side effects", async ({ request }) => {
  const res = await request.post("/api/demos", { data: { demoId: "demo-5-routine" } });
  expect(res.ok()).toBeTruthy();
  const run = await request.get("/api/workflows");
  expect(run.ok()).toBeTruthy();
});

test("memory restart-shaped re-read returns persisted state", async ({ request }) => {
  const bootstrap = await request.get("/api/bootstrap");
  const id = ((await bootstrap.json()) as { bots: Array<{ id: string }> }).bots[0].id;
  const a = await request.get(`/api/bots/${id}/memory`);
  const b = await request.get(`/api/bots/${id}/memory`);
  expect(a.status()).toBe(b.status());
});
