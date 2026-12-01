import test from "node:test";
import assert from "node:assert/strict";
import { boot } from "@/lib/server/service";
import { listBots, listWorkflowRuns, listWorkflowTasks } from "@/lib/server/db";
import { cancelWorkflowRun, createWorkflowRun, executeWorkflowRun, recoverInterruptedRuns, runOperationOnce } from "@/lib/server/execution-engine";
import { saveWorkflowRun, saveWorkflowTask } from "@/lib/server/db";
import type { ExecutionPlan } from "@/lib/shared/types";

function plan(bots0: string, key = "t"): ExecutionPlan {
  return {
    objective: "reliability", constraints: [], deliverables: [], requiredCapabilities: [], plannerSource: "heuristic",
    tasks: [{ taskKey: key, title: key, description: key, assignedBotId: bots0, taskType: "research", priority: 50, complexity: "low", dependencies: [], approvalRequired: false, timeoutMs: 100 }],
  };
}

test("E1: concurrent requests with same idempotency key -> atomic single run", async () => {
  await boot();
  const bots = await listBots();
  const p = plan(bots[0].id);
  const key = `idem-${Date.now()}`;
  const [a, b, c] = await Promise.all([
    createWorkflowRun({ instruction: "x", plan: p, idempotencyKey: key }),
    createWorkflowRun({ instruction: "x", plan: p, idempotencyKey: key }),
    createWorkflowRun({ instruction: "x", plan: p, idempotencyKey: key }),
  ]);
  assert.equal(a.run.id, b.run.id);
  assert.equal(b.run.id, c.run.id);
  const runs = await listWorkflowRuns(200);
  const matching = runs.filter((r) => r.idempotencyKey === key);
  assert.equal(matching.length, 1, `exactly one run for key, got ${matching.length}`);
  const tasks = await listWorkflowTasks(a.run.id);
  assert.equal(tasks.length, p.tasks.length, "tasks inserted once");
  // sequential repeat also returns same
  const d = await createWorkflowRun({ instruction: "x", plan: p, idempotencyKey: key });
  assert.equal(d.run.id, a.run.id);
  assert.equal((await listWorkflowRuns(200)).filter((r) => r.idempotencyKey === key).length, 1);
});

test("E2/E6: timeout during an actually-cancellable operation; no output persisted after timeout", async () => {
  await boot();
  const bots = await listBots();
  const run = await createWorkflowRun({ instruction: "x", plan: plan(bots[0].id), maxRetries: 1 });
  let abortedSeen = false;
  let settledSideEffects = 0; void settledSideEffects;
  const settled = await executeWorkflowRun(run.run.id, {
    executor: (task, _bot, _up, signal) =>
      new Promise<string>((_resolve, reject) => {
        const onAbort = () => { abortedSeen = true; reject(new Error("operation cancelled")); };
        if (signal.aborted) return onAbort();
        signal.addEventListener("abort", onAbort, { once: true });
        // long op; would set side effect at 500ms but timeout is 100ms
        setTimeout(() => { settledSideEffects++; _resolve("late"); }, 500);
      }),
  });
  const task = settled.tasks[0];
  assert.ok(abortedSeen, "AbortSignal must be delivered to the cancellable operation");
  assert.notEqual(task.status, "SUCCEEDED");
  assert.ok(task.status === "FAILED" || task.status === "READY");
  assert.ok(!task.output || task.output !== "late", "timed-out output must not be persisted");
});

test("E4/E5: duplicate side effects prevented via runOperationOnce", async () => {
  await boot();
  let calls = 0;
  const fn = async () => { calls++; return { n: calls }; };
  const [r1, r2] = await Promise.all([runOperationOnce("op-key-1", "memory", fn), runOperationOnce("op-key-1", "memory", fn)]);
  assert.equal(calls, 1);
  assert.deepEqual(r1, r2);
  // retry after completion returns cached
  const r3 = await runOperationOnce("op-key-1", "memory", fn);
  assert.equal(calls, 1);
  assert.deepEqual(r3, r1);
});

test("E3: cancelled tasks cannot persist new side effects", async () => {
  await boot();
  const bots = await listBots();
  const run = await createWorkflowRun({ instruction: "x", plan: plan(bots[0].id), maxRetries: 0 });
  let completedSideEffects = 0; void completedSideEffects;
  const promise = executeWorkflowRun(run.run.id, {
    executor: async (_t, _b, _u, signal) => {
      await new Promise((r) => setTimeout(r, 120));
      if (signal.aborted) throw new Error("aborted");
      completedSideEffects++;
      return "should-not-persist";
    },
  });
  // cancel mid-flight
  setTimeout(() => { void cancelWorkflowRun(run.run.id); }, 30);
  const settled = await promise;
  const task = settled.tasks[0];
  assert.equal(task.status, "CANCELLED");
  assert.ok(!task.output, "cancelled task must not persist output");
  // side effect inside executor may or may not run, but it must not be persisted
  const tasks = await listWorkflowTasks(run.run.id);
  assert.equal(tasks[0].status, "CANCELLED");
  assert.ok(!tasks[0].output);
});

test("E-simulated worker interruption + recovery preserves completed tasks", async () => {
  await boot();
  const bots = await listBots();
  const now = new Date().toISOString();
  await saveWorkflowRun({ id: "run-crash", title: "x", objective: "x", status: "RUNNING", plan: plan(bots[0].id), origin: "api", createdAt: now, updatedAt: now });
  await saveWorkflowTask({ id: "done", runId: "run-crash", taskKey: "done", title: "d", description: "d", assignedBotId: bots[0].id, taskType: "research", priority: 50, complexity: "low", dependencies: [], status: "SUCCEEDED", output: "kept", approvalRequired: false, approvalStatus: "none", retryCount: 0, maxRetries: 2, timeoutMs: 5000, skills: [], createdAt: now, completedAt: now, updatedAt: now });
  await saveWorkflowTask({ id: "stuck", runId: "run-crash", taskKey: "stuck", title: "s", description: "s", assignedBotId: bots[0].id, taskType: "research", priority: 50, complexity: "low", dependencies: ["done"], status: "RUNNING", leaseOwner: "worker-999999", leaseExpiresAt: new Date(Date.now() - 5000).toISOString(), attemptId: "att-dead", approvalRequired: false, approvalStatus: "none", retryCount: 0, maxRetries: 2, timeoutMs: 5000, skills: [], createdAt: now, updatedAt: now });
  const rec = await recoverInterruptedRuns();
  assert.ok(rec.resumedRuns.includes("run-crash"));
  const tasks = await listWorkflowTasks("run-crash");
  assert.equal(tasks.find((t) => t.id === "done")?.status, "SUCCEEDED");
  assert.equal(tasks.find((t) => t.id === "done")?.output, "kept");
});
