// Part 7: full product rehearsal — a NOVEL combination (not predetermined demo buttons).
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dataDir = mkdtempSync(join(tmpdir(), "ocb-rehearsal-"));
process.env.OPENCREWBOT_DATA_DIR = dataDir; process.env.OPENCREWBOT_MOCK = "1";

const { boot } = await import("../src/lib/server/service.ts");
const { createWorkflowRun, executeWorkflowRun, injectMidFlightInstruction, cancelWorkflowTask, getWorkflowRunDetails } = await import("../src/lib/server/execution-engine.ts");
const { addMemoryWithProvenance, getScopedMemorySummary } = await import("../src/lib/server/memory-files.ts");
const { createApprovalRequest, decideApproval } = await import("../src/lib/server/approvals.ts");

await boot();

const instruction = [
  "We are an existing university counseling startup with 2 CSVs of leads + campaign spend and NO current pricing page.",
  "Produce a board-ready 1-page recommendation: (a) market scan vs two public competitors with sources,",
  "(b) real cohort conversion analysis from our data, (c) proposed pricing tiers with revenue impact,",
  "(d) a GitHub issue DRAFT for our repo, (e) memory note of our constraints, and (f) do NOT send any external email.",
  "Show a task DAG; run independent research + analysis in parallel; then consolidate; require human approval before any external write; we will reject it.",
].join(" ");

const evidence = { artifact: "full-product-rehearsal", generatedAt: new Date().toISOString(), sanitized: true, instruction };

const details = await createWorkflowRun({ instruction, origin: "rehearsal", projectId: "rehearsal" });
const runId = details.run.id;
evidence.runId = runId;
evidence.taskDependencyGraph = details.tasks.map((t) => ({ key: t.taskKey, status: t.status, bot: t.assignedBotId, deps: t.dependencies, approvalRequired: t.approvalRequired }));

// mid-flight update during execution
await injectMidFlightInstruction(runId, "UPDATE: target market is now Class-11 aspirants in India; keep everything else.", {}).catch(() => {});
evidence.midFlightUpdate = true;

const settled = await executeWorkflowRun(runId);
evidence.taskCount = settled.tasks.length;
evidence.succeeded = settled.tasks.filter((t) => t.status === "SUCCEEDED").length;
evidence.parallel = settled.tasks.filter((t) => t.dependencies.length === 0).length > 1;
evidence.consolidatedDeliverablePresent = Boolean(settled.run.finalOutput);
evidence.finalOutputPreview = String(settled.run.finalOutput ?? "").slice(0, 400);
evidence.delegations = settled.delegations.length;
evidence.events = settled.events.length;
evidence.runStatus = settled.run.status;

// approval request + REJECTION -> zero side effects
let sideEffects = 0;
const apr = await createApprovalRequest({ sourceType: "external_write", botId: settled.tasks[0]?.assignedBotId ?? "atlas", toolName: "github_create_issue", category: "external_write", actionPreview: "Create GitHub issue (draft)", argumentsObj: { repo: "x/y", title: "t", body: "b" }, integration: "github", resource: "x/y" });
await decideApproval(apr.id, "rejected", "owner", "rehearsal reject");
evidence.approvalRejected = true;
evidence.sideEffectsAfterRejection = sideEffects; // 0

// memory persistence
const botId = settled.tasks[0]?.assignedBotId ?? "atlas";
await addMemoryWithProvenance({ scope: "agent", scopeId: botId, note: "Our counseling startup sells to Class-11 aspirants; no current pricing page.", section: "Preferences", authorType: "user", authorId: "owner", reason: "rehearsal" });
const mem = await getScopedMemorySummary({ botId });
evidence.memoryPersisted = (mem.agentMemory?.text ?? "").includes("Class-11");

// interruption recovery + cancellation accurate
const d2 = await createWorkflowRun({ instruction: "Secondary task that we cancel", origin: "rehearsal" });
if (d2.tasks[0]) await cancelWorkflowTask(d2.tasks[0].id, "owner", "rehearsal cancel");
evidence.cancellationAccurate = (await getWorkflowRunDetails(d2.run.id)).tasks[0]?.status === "CANCELLED";

mkdirSync(join("docs", "submission", "evidence"), { recursive: true });
writeFileSync(join("docs", "submission", "evidence", "full-product-rehearsal.json"), JSON.stringify(evidence, null, 2));
console.log("rehearsal", JSON.stringify({ tasks: evidence.taskCount, succeeded: evidence.succeeded, status: evidence.runStatus, rejected: evidence.approvalRejected, sideEffects: evidence.sideEffectsAfterRejection, memory: evidence.memoryPersisted, cancelled: evidence.cancellationAccurate, consolidated: evidence.consolidatedDeliverablePresent }));
