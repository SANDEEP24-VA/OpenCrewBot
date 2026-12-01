import test from "node:test";
import assert from "node:assert/strict";
import { boot, createBot, deleteBot, updateBot } from "@/lib/server/service";
import { appliedMigrations, listBots, listRooms, listSchedules, saveWorkflowTask, saveWorkflowRun } from "@/lib/server/db";
import { previewAgentFromNaturalLanguage } from "@/lib/server/agent-factory";

test("Phase 0/2/3: incremental migrations, >=8 specialized agents, >=4 rooms, and default schedule", async () => {
  await boot();
  const migrations = await appliedMigrations();
  assert.ok(migrations.length >= 4, `Expected >=4 migrations, got ${migrations.length}`);

  const bots = await listBots();
  assert.ok(bots.length >= 8, `Expected >=8 configurable agents, got ${bots.length}`);
  assert.ok(bots.some((b) => b.title.includes("Chief of Staff")));

  const rooms = await listRooms();
  assert.ok(rooms.length >= 4, `Expected >=4 collaboration rooms, got ${rooms.length}`);

  const schedules = await listSchedules();
  assert.ok(schedules.length >= 1, "Expected at least 1 default scheduled workflow");
});

test("Phase 2: Dynamic Agent Factory preview, validation, CRUD, and dependency-checked deletion", async () => {
  await boot();
  const preview = await previewAgentFromNaturalLanguage(
    "Create a university admissions research specialist who investigates universities, compares requirements, collects verified evidence, and prepares structured research reports.",
  );
  assert.ok(preview.config.name.length >= 2);
  assert.ok((preview.config.capabilities ?? []).length >= 1);
  assert.ok((preview.config.skills ?? []).includes("market-research"));
  assert.equal(preview.config.tools.webSearch, true);

  const created = await createBot(preview.config);
  assert.ok(created.id);
  const updated = await updateBot(created.id, { title: "Admissions Lead" });
  assert.equal(updated.title, "Admissions Lead");

  // Attach an active workflow task to block unsafe deletion
  const now = new Date().toISOString();
  await saveWorkflowRun({
    id: "run-dep-check",
    title: "Dep check",
    objective: "Check bot deletion guard",
    status: "RUNNING",
    plan: {
      objective: "Check",
      constraints: [],
      deliverables: [],
      requiredCapabilities: [],
      plannerSource: "heuristic",
      tasks: [],
    },
    origin: "api",
    createdAt: now,
    updatedAt: now,
  });
  await saveWorkflowTask({
    id: "tsk-dep-check",
    runId: "run-dep-check",
    taskKey: "check_task",
    title: "Active task",
    description: "Running",
    assignedBotId: created.id,
    taskType: "research",
    priority: 50,
    complexity: "low",
    dependencies: [],
    status: "RUNNING",
    approvalRequired: false,
    approvalStatus: "none",
    retryCount: 0,
    maxRetries: 1,
    timeoutMs: 10000,
    skills: [],
    createdAt: now,
    updatedAt: now,
  });

  await assert.rejects(() => deleteBot(created.id), /active workflow task/i);

  // Mark task terminal, then deletion succeeds
  await saveWorkflowTask({
    id: "tsk-dep-check",
    runId: "run-dep-check",
    taskKey: "check_task",
    title: "Active task",
    description: "Done",
    assignedBotId: created.id,
    taskType: "research",
    priority: 50,
    complexity: "low",
    dependencies: [],
    status: "SUCCEEDED",
    approvalRequired: false,
    approvalStatus: "none",
    retryCount: 0,
    maxRetries: 1,
    timeoutMs: 10000,
    skills: [],
    createdAt: now,
    updatedAt: now,
  });
  await deleteBot(created.id);
  const remaining = await listBots();
  assert.equal(remaining.some((b) => b.id === created.id), false);
});
