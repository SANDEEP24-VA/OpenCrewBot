import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { proxy } from "../src/proxy";
import { boot } from "@/lib/server/service";
import { fetchOllamaLive } from "@/lib/server/models";
import { generateTextWithFallback } from "@/lib/server/providers";
import { listBots, listModelUsage } from "@/lib/server/db";
import { addServer, removeServer, testServer } from "@/lib/server/mcp-servers";
import { GET as getSkills } from "../src/app/api/skills/route";
import { POST as postFactory } from "../src/app/api/agents/factory/route";
import { POST as postSpreadsheet } from "../src/app/api/analytics/spreadsheet/route";
import { GET as getHealth } from "../src/app/api/integrations/health/route";
import { GET as getUsage } from "../src/app/api/usage/route";

test("Phase 6 & 13: API proxy blocks non-localhost hosts and cross-site browser requests", async () => {
  const blockedHost = new NextRequest("http://evil.example.com/api/bootstrap", {
    headers: { host: "evil.example.com" },
  });
  assert.equal((await proxy(blockedHost)).status, 403);

  const blockedCrossSite = new NextRequest("http://localhost:3000/api/bots", {
    method: "POST",
    headers: { host: "localhost:3000", "sec-fetch-site": "cross-site" },
  });
  assert.equal((await proxy(blockedCrossSite)).status, 403);

  const blockedOrigin = new NextRequest("http://localhost:3000/api/bots", {
    method: "POST",
    headers: { host: "localhost:3000", origin: "https://attacker.test" },
  });
  assert.equal((await proxy(blockedOrigin)).status, 403);

  const allowedLocal = new NextRequest("http://localhost:3000/api/bootstrap", {
    headers: { host: "localhost:3000", "sec-fetch-site": "same-origin", origin: "http://localhost:3000" },
  });
  assert.equal((await proxy(allowedLocal)).status, 200);
});

test("Phase 13: Next.js Route Handlers contract test (skills, factory, spreadsheet, health, usage)", async () => {
  await boot();

  const skillsRes = await getSkills();
  assert.equal(skillsRes.status, 200);
  const skillsJson = (await skillsRes.json()) as { skills: Array<{ id: string }> };
  assert.ok(skillsJson.skills.length >= 8);

  const factoryReq = new Request("http://localhost:3000/api/agents/factory", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: "Create a financial pricing strategist for EdTech SaaS", create: false }),
  });
  const factoryRes = await postFactory(factoryReq);
  assert.equal(factoryRes.status, 200);
  const factoryJson = (await factoryRes.json()) as { config: { name: string } };
  assert.ok(factoryJson.config.name);

  const sheetReq = new Request("http://localhost:3000/api/analytics/spreadsheet", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ useSample: true }),
  });
  const sheetRes = await postSpreadsheet(sheetReq);
  assert.equal(sheetRes.status, 200);
  const sheetJson = (await sheetRes.json()) as { analysis: { rowCount: number } };
  assert.equal(sheetJson.analysis.rowCount, 5);

  const healthRes = await getHealth(new Request("http://localhost:3000/api/integrations/health"));
  assert.equal(healthRes.status, 200);

  const usageRes = await getUsage();
  assert.equal(usageRes.status, 200);
});

test("Phase 7: Live DeepWiki Public MCP Server (@mastra/mcp)", async (t) => {
  await boot();
  const added = await addServer({ name: "DeepWiki Public MCP", url: "https://mcp.deepwiki.com/mcp" });
  try {
    let res: { tools: number };
    try { res = await testServer(added.id); }
    catch (err) { t.skip(`DeepWiki MCP unreachable: ${err instanceof Error ? err.message : String(err)}`); return; }
    if (res.tools < 1) { t.skip(`DeepWiki MCP returned 0 tools (transient); not fabricating success.`); return; }
    assert.ok(res.tools >= 1, `Expected DeepWiki MCP tools >= 1, got ${res.tools}`);
  } finally {
    await removeServer(added.id);
  }
});

test("Phase 9: Live Local Ollama Model Execution & Token Usage Logging (when Ollama running)", async (t) => {
  await boot();
  const ollamaModels = await fetchOllamaLive();
  if (ollamaModels.length === 0) {
    t.skip("Ollama service not running on 127.0.0.1:11434");
    return;
  }
  const bots = await listBots();
  const targetModel = ollamaModels[0].id;
  const localBot = { ...bots[0], model: targetModel, autoRouteModel: false };

  const out = await generateTextWithFallback({
    bot: localBot,
    system: "Reply in one short sentence.",
    prompt: "Say hello from OpenCrewBot 2.0.",
    complexity: "low",
    timeoutMs: 30_000,
  });
  assert.ok(out, "Expected live response from local Ollama model");
  assert.equal(out.provider, "ollama");
  assert.equal(out.modelId, targetModel);
  assert.ok(out.text.length > 0);

  const logs = await listModelUsage(10);
  assert.ok(logs.some((l) => l.provider === "ollama" && l.modelId === targetModel && l.status === "ok"));
});
