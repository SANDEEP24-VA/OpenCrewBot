import test from "node:test";
import assert from "node:assert/strict";
import { boot } from "@/lib/server/service";
import { listBots, saveWorkflowRun, saveWorkflowTask } from "@/lib/server/db";
import { planInstruction, repairExecutionPlan, validateExecutionPlan } from "@/lib/server/planner";
import {
  cancelWorkflowRun,
  createWorkflowRun,
  executeWorkflowRun,
  getWorkflowRunDetails,
  injectMidFlightInstruction,
  recoverInterruptedRuns,
} from "@/lib/server/execution-engine";
import type { ExecutionPlan } from "@/lib/shared/types";

test("Phase 1.1: Chief of Staff DAG validation rejects cycles/missing bots and repairs invalid plans", async () => {
  await boot();
  const bots = await listBots();

  const cyclic: ExecutionPlan = {
    objective: "Test cycle",
    constraints: [],
    deliverables: [],
    requiredCapabilities: [],
    plannerSource: "model",
    tasks: [
      {
        taskKey: "a",
        title: "Task A",
        description: "First",
        assignedBotId: "nonexistent-bot",
        taskType: "research",
        priority: 50,
        complexity: "low",
        dependencies: ["b"],
        approvalRequired: false,
      },
      {
        taskKey: "b",
        title: "Task B",
        description: "Second",
        assignedBotId: bots[0].id,
        taskType: "consolidation",
        priority: 40,
        complexity: "low",
        dependencies: ["a"],
        approvalRequired: false,
      },
    ],
  };

  const invalid = validateExecutionPlan(cyclic, bots);
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.some((e) => e.includes("cycle")));
  assert.ok(invalid.errors.some((e) => e.includes("unknown bot")));

  const repaired = repairExecutionPlan(cyclic, bots);
  const repairedCheck = validateExecutionPlan(repaired, bots);
  assert.equal(repairedCheck.valid, true);
  assert.equal(repaired.plannerSource, "repaired");

  const { plan, validation } = await planInstruction(
    "Research MeetUniversity competitors and pricing, analyze funnel CSV metrics, and create a marketing campaign",
    { bots },
  );
  assert.equal(validation.valid, true);
  assert.ok(plan.tasks.length >= 3);
});

test("Phase 1.2: Bounded parallel execution + sequential dependencies + idempotency", async () => {
  await boot();
  const bots = await listBots();
  const plan: ExecutionPlan = {
    objective: "Parallel + Sequential DAG",
    constraints: [],
    deliverables: [],
    requiredCapabilities: [],
    plannerSource: "heuristic",
    tasks: [
      {
        taskKey: "p1",
        title: "Parallel 1",
        description: "Branch 1",
        assignedBotId: bots[0].id,
        taskType: "research",
        priority: 90,
        complexity: "low",
        dependencies: [],
        approvalRequired: false,
      },
      {
        taskKey: "p2",
        title: "Parallel 2",
        description: "Branch 2",
        assignedBotId: bots[1].id,
        taskType: "competitor_analysis",
        priority: 85,
        complexity: "low",
        dependencies: [],
        approvalRequired: false,
      },
      {
        taskKey: "seq",
        title: "Consolidate",
        description: "Depends on p1 and p2",
        assignedBotId: bots[0].id,
        taskType: "consolidation",
        priority: 10,
        complexity: "low",
        dependencies: ["p1", "p2"],
        approvalRequired: false,
      },
    ],
  };

  const created = await createWorkflowRun({
    instruction: "Parallel DAG test",
    plan,
    idempotencyKey: "idem-dag-1",
  });
  const duplicate = await createWorkflowRun({
    instruction: "Parallel DAG test",
    plan,
    idempotencyKey: "idem-dag-1",
  });
  assert.equal(created.run.id, duplicate.run.id, "Idempotency key must prevent duplicate run");

  const timeline: Record<string, { start: number; end: number }> = {};
  const settled = await executeWorkflowRun(created.run.id, {
    concurrency: 2,
    executor: async (task, _bot, upstream) => {
      const start = Date.now();
      await new Promise((r) => setTimeout(r, 80));
      const end = Date.now();
      timeline[task.taskKey] = { start, end };
      if (task.taskKey === "seq") {
        assert.ok(upstream.p1 && upstream.p2, "Sequential task must receive upstream outputs");
      }
      return `output-${task.taskKey}`;
    },
  });

  assert.equal(settled.run.status, "SUCCEEDED");
  // Verify p1 & p2 overlapped concurrently and seq ran after both finished
  assert.ok(timeline.p1.start < timeline.p2.end && timeline.p2.start < timeline.p1.end, "p1 and p2 must run concurrently");
  assert.ok(timeline.seq.start >= Math.max(timeline.p1.end, timeline.p2.end) - 5, "seq must run after p1 and p2");
});

test("Phase 1.4: Retries, timeout failure propagation, mid-flight update, and restart recovery", async () => {
  await boot();
  const bots = await listBots();

  // 1. Retry + Timeout + Downstream cancellation propagation
  const failPlan: ExecutionPlan = {
    objective: "Failure propagation",
    constraints: [],
    deliverables: [],
    requiredCapabilities: [],
    plannerSource: "heuristic",
    tasks: [
      {
        taskKey: "flaky_ok",
        title: "Recovers on retry",
        description: "Fails once then succeeds",
        assignedBotId: bots[0].id,
        taskType: "research",
        priority: 80,
        complexity: "low",
        dependencies: [],
        approvalRequired: false,
        timeoutMs: 5000,
      },
      {
        taskKey: "will_timeout",
        title: "Times out",
        description: "Exceeds timeout",
        assignedBotId: bots[1].id,
        taskType: "research",
        priority: 70,
        complexity: "low",
        dependencies: [],
        approvalRequired: false,
        timeoutMs: 80,
      },
      {
        taskKey: "downstream",
        title: "Blocked downstream",
        description: "Depends on will_timeout",
        assignedBotId: bots[0].id,
        taskType: "consolidation",
        priority: 10,
        complexity: "low",
        dependencies: ["flaky_ok", "will_timeout"],
        approvalRequired: false,
      },
    ],
  };

  const run1 = await createWorkflowRun({ instruction: "Failure test", plan: failPlan, maxRetries: 1 });
  let flakyAttempts = 0;
  const settled1 = await executeWorkflowRun(run1.run.id, {
    executor: async (task) => {
      if (task.taskKey === "flaky_ok") {
        flakyAttempts++;
        if (flakyAttempts === 1) throw new Error("Transient network glitch");
        return "recovered-ok";
      }
      if (task.taskKey === "will_timeout") {
        await new Promise((r) => setTimeout(r, 300));
        return "too-late";
      }
      return "done";
    },
  });

  assert.equal(settled1.run.status, "FAILED");
  assert.equal(settled1.tasks.find((t) => t.taskKey === "flaky_ok")?.status, "SUCCEEDED");
  assert.equal(settled1.tasks.find((t) => t.taskKey === "will_timeout")?.status, "FAILED");
  assert.equal(settled1.tasks.find((t) => t.taskKey === "downstream")?.status, "CANCELLED");

  // 2. Restart recovery of a crashed RUNNING task (simulated foreign PID + expired lease)
  const now = new Date().toISOString();
  const crashedRunId = "run-crashed-boot";
  await saveWorkflowRun({
    id: crashedRunId,
    title: "Crashed run",
    objective: "Recover after restart",
    status: "RUNNING",
    plan: {
      objective: "Recover",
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
    id: "tsk-already-done",
    runId: crashedRunId,
    taskKey: "done_before_crash",
    title: "Already done",
    description: "Completed before restart",
    assignedBotId: bots[0].id,
    taskType: "research",
    priority: 90,
    complexity: "low",
    dependencies: [],
    status: "SUCCEEDED",
    output: "saved-output",
    approvalRequired: false,
    approvalStatus: "none",
    retryCount: 0,
    maxRetries: 2,
    timeoutMs: 5000,
    skills: [],
    createdAt: now,
    completedAt: now,
    updatedAt: now,
  });
  await saveWorkflowTask({
    id: "tsk-crashed-mid",
    runId: crashedRunId,
    taskKey: "crashed_mid",
    title: "Crashed mid-run",
    description: "Was running when server crashed",
    assignedBotId: bots[1].id,
    taskType: "operations",
    priority: 50,
    complexity: "low",
    dependencies: ["done_before_crash"],
    status: "RUNNING",
    leaseOwner: "worker-999999",
    leaseExpiresAt: new Date(Date.now() - 10_000).toISOString(),
    attemptId: "att-dead",
    approvalRequired: false,
    approvalStatus: "none",
    retryCount: 0,
    maxRetries: 2,
    timeoutMs: 5000,
    skills: [],
    createdAt: now,
    updatedAt: now,
  });

  const rec = await recoverInterruptedRuns();
  assert.ok(rec.resumedRuns.includes(crashedRunId));
  const afterRec = await executeWorkflowRun(crashedRunId);
  assert.equal(afterRec.tasks.find((t) => t.id === "tsk-already-done")?.status, "SUCCEEDED");
  assert.equal(afterRec.tasks.find((t) => t.id === "tsk-crashed-mid")?.status, "SUCCEEDED");
  assert.equal(afterRec.run.status, "SUCCEEDED");

  // 3. Mid-flight instruction injection & cancellation
  const run3 = await createWorkflowRun({ instruction: "Initial run", plan: failPlan });
  await injectMidFlightInstruction(run3.run.id, "Focus on Class 11 students", { cancelPendingKeys: ["will_timeout"] });
  const afterInject = await getWorkflowRunDetails(run3.run.id);
  assert.ok(afterInject.run.objective.includes("Focus on Class 11 students"));
  assert.equal(afterInject.tasks.find((t) => t.taskKey === "will_timeout")?.status, "CANCELLED");
  const cancelled = await cancelWorkflowRun(run3.run.id);
  assert.equal(cancelled.run.status, "CANCELLED");
});
