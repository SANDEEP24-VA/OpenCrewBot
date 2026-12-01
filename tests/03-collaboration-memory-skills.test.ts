import test from "node:test";
import assert from "node:assert/strict";
import { boot } from "@/lib/server/service";
import { listBots, listMemoryRecords, listRooms } from "@/lib/server/db";
import { delegateToAgent, MAX_DELEGATION_DEPTH } from "@/lib/server/collaboration";
import { addMemoryWithProvenance, memoryForPrompt, readMemory, redactSecrets, syncManualMemoryEdit } from "@/lib/server/memory-files";
import { systemPrompt } from "@/lib/server/prompt";
import { discoverSkillsForTask, listSkills } from "@/lib/server/skills";

test("Phase 3: Multi-agent delegation protocol, depth guard, circular & duplicate prevention", async () => {
  await boot();
  const bots = await listBots();
  const [a, b] = bots;

  const ok = await delegateToAgent({
    runId: "run-collab-test",
    sourceBotId: a.id,
    targetBotId: b.id,
    objective: "Verify MeetUniversity pricing page",
    context: "Need confirmation on public pricing tiers",
    depth: 1,
  });
  assert.equal(ok.status, "COMPLETED");
  assert.ok(ok.response && ok.response.length > 10);

  // Duplicate suppression
  const dup = await delegateToAgent({
    runId: "run-collab-test",
    sourceBotId: a.id,
    targetBotId: b.id,
    objective: "Verify MeetUniversity pricing page",
    context: "Repeat",
    depth: 1,
  });
  assert.equal(dup.status, "REJECTED");
  assert.match(dup.error ?? "", /duplicate/i);

  // Circular delegation blocked
  const circ = await delegateToAgent({
    runId: "run-collab-test",
    sourceBotId: b.id,
    targetBotId: a.id,
    objective: "Loop back",
    context: "",
    depth: 2,
    chain: [a.id, b.id],
  });
  assert.equal(circ.status, "REJECTED");
  assert.match(circ.error ?? "", /circular/i);

  // Depth limit enforced
  const deep = await delegateToAgent({
    runId: "run-collab-test",
    sourceBotId: a.id,
    targetBotId: b.id,
    objective: "Too deep",
    context: "",
    depth: MAX_DELEGATION_DEPTH + 1,
  });
  assert.equal(deep.status, "REJECTED");
  assert.match(deep.error ?? "", /depth/i);
});

test("Phase 4: Persistent memory, secret redaction, room/project isolation, and user correction precedence", async () => {
  await boot();
  const bots = await listBots();
  const rooms = await listRooms();
  const bot = bots[0];
  const room = rooms[0];

  // Secret redaction
  const redacted = redactSecrets("api_key=sk-1234567890abcdef123456");
  assert.equal(redacted.includes("1234567890abcdef"), false);

  // Teach preference -> persist -> correct via file edit -> verify prompt loads corrected preference
  await addMemoryWithProvenance({
    scope: "agent",
    scopeId: bot.id,
    section: "Preferences",
    note: "Always format budgets in EUR only.",
    authorType: "user",
    authorId: "owner",
    reason: "Initial user preference",
  });
  await addMemoryWithProvenance({
    scope: "room",
    scopeId: room.id,
    section: "Decisions",
    note: "Target audience is Class 11 students.",
    authorType: "bot",
    authorId: bot.id,
    reason: "Room alignment",
  });
  await addMemoryWithProvenance({
    scope: "project",
    scopeId: "project-isolated-alpha",
    section: "Scope",
    note: "Alpha secret project metric 42.",
    authorType: "user",
    authorId: "owner",
    reason: "Project isolation test",
  });

  const md = readMemory(bot.id, "agent");
  assert.ok(md.includes("Always format budgets in EUR only."));

  // Edit file directly to correct preference
  const editedMd = md.replace("Always format budgets in EUR only.", "Always format budgets in INR and USD.");
  await syncManualMemoryEdit("agent", bot.id, editedMd, "owner");

  const promptAfter = systemPrompt(bot, [], [], { roomId: room.id, projectId: "project-isolated-beta" });
  assert.ok(promptAfter.includes("Always format budgets in INR and USD."));
  assert.equal(promptAfter.includes("EUR only"), false);
  assert.ok(promptAfter.includes("Target audience is Class 11 students."));
  assert.equal(promptAfter.includes("Alpha secret project metric 42"), false, "Cross-project memory must stay isolated");

  const records = await listMemoryRecords("agent", bot.id, true);
  assert.ok(records.some((r) => r.status === "superseded"));
  assert.ok(records.some((r) => r.status === "active" && r.edited));
  assert.ok(memoryForPrompt(bot.id, "agent").text.includes("INR and USD"));
});

test("Phase 5: >=8 reusable skills with structured manifests and dynamic discovery", () => {
  const skills = listSkills();
  assert.ok(skills.length >= 8, `Expected >=8 skills, got ${skills.length}`);
  for (const s of skills) {
    assert.ok(s.id && s.name && s.description && s.instructions);
    assert.ok(s.requiredCapabilities.length > 0);
    assert.ok(Object.keys(s.outputSchema).length > 0);
  }

  const matched = discoverSkillsForTask("Analyze the sales funnel CSV and inspect our GitHub repo code quality");
  const ids = matched.map((m) => m.id);
  assert.ok(ids.includes("data-analysis"));
  assert.ok(ids.includes("code-review"));
});
