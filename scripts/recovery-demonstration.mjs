// Part 3.6 / Part 4.5 failure-injection recovery demonstration (isolated temp DB).
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dataDir = mkdtempSync(join(tmpdir(), "ocb-recovery-"));
process.env.OPENCREWBOT_DATA_DIR = dataDir;
process.env.OPENCREWBOT_MOCK = "1";

const { boot } = await import("../src/lib/server/service.ts");
const { db } = await import("../src/lib/server/db.ts");
const eo = await import("../src/lib/server/effectively-once.ts");
const { createWorkflowRun, recoverInterruptedRuns, cancelWorkflowRun, getWorkflowRunDetails } = await import("../src/lib/server/execution-engine.ts");

await boot();

const evidence = { artifact: "recovery-demonstration", generatedAt: new Date().toISOString(), dataDirSanitized: "<isolated-tmp>", steps: [] };
const log = (name, data) => { evidence.steps.push({ name, at: new Date().toISOString(), ...data }); };

// 1-3. start an effectively-once op; begin; simulate interruption before completion
const opKey = `demo:recovery:${Date.now()}`;
let sideEffects = 0;
try {
  await eo.runEffectivelyOnce(opKey, "demo", async () => { sideEffects++; throw new eo.OutcomeUnknownError("simulated interruption: response lost after provider received request"); });
} catch { /* expected */ }
const recAfter = await eo.getOperation(opKey);
log("after-simulated-interruption", { opKey, sideEffects, status: recAfter?.status });
// NOTE: provider may have executed; we must NOT blindly retry. sideEffects==1; status OUTCOME_UNKNOWN.

// 4. restart worker -> recovery worker
const recovered = await eo.recoverStuckOperations();
log("restart-recoverStuckOperations", { stuck: recovered.stuck.length, unknown: recovered.unknown.length, pendingOutbox: recovered.pendingOutbox });

// 5-7. verify no duplicate write; retry refused; reconcile
let dupAttempts = 0;
try { await eo.runEffectivelyOnce(opKey, "demo", async () => { dupAttempts++; sideEffects++; }); } catch { /* refused */ }
const beforeReconcile = await eo.getOperation(opKey);
await eo.reconcileOperation(opKey, "SUCCEEDED", { verified: "provider confirms single write" }, "reconciliation check");
const afterReconcile = await eo.getOperation(opKey);
log("no-duplicate-and-reconcile", { dupAttempts, sideEffects, beforeStatus: beforeReconcile?.status, afterStatus: afterReconcile?.status });

// 8. task-level restart recovery: a RUNNING task with expired lease reclaimed; SUCCEEDED not re-run
const details = await createWorkflowRun({ instruction: "Recovery demo: competitor scan", origin: "demo" });
const runId = details.run.id;
const client = await db();
await client.execute({ sql: `UPDATE workflow_tasks SET status='RUNNING', lease_owner='dead-worker', lease_expires_at='2000-01-01T00:00:00.000Z' WHERE run_id=? AND task_key=?`, args: [runId, details.tasks[0].taskKey] });
const recoveredRuns = await recoverInterruptedRuns();
const after = await getWorkflowRunDetails(runId);
const completedNotDuplicated = after.tasks.filter((t) => t.status === "SUCCEEDED").length;
log("task-restart-recovery", { recoveredRuns: recoveredRuns.resumedRuns.length, tasks: after.tasks.map((t) => ({ key: t.taskKey, status: t.status })), completedNotDuplicated });

// cancellation accurate
await cancelWorkflowRun(runId, "owner", "recovery demo cancel").catch(() => {});
const cancelled = await getWorkflowRunDetails(runId);
log("cancellation", { status: cancelled.run.status });

// audit record persisted
const auditRows = (await client.execute({ sql: `SELECT COUNT(*) n FROM workflow_events WHERE run_id=?`, args: [runId] })).rows[0];
evidence.auditRecordPersisted = Number((auditRows ?? {}).n ?? 0) > 0;
evidence.honestGuarantee = "at-least-once base + effectively-once for supported; OUTCOME_UNKNOWN not blindly retried; reconciliation; NOT universal exactly-once";

mkdirSync(join("docs", "submission", "evidence"), { recursive: true });
writeFileSync(join("docs", "submission", "evidence", "recovery-demonstration.json"), JSON.stringify(evidence, null, 2));
console.log("recovery demonstration ->", JSON.stringify({ sideEffects, dupAttempts, after: afterReconcile?.status, audit: evidence.auditRecordPersisted }));
try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
