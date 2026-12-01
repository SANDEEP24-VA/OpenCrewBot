// Durable Task Execution Engine for OpenCrewBot 2.0.
// Delivery guarantee: At-least-once task execution backed by SQLite transactions,
// lease-based task claiming, idempotency keys, bounded parallelism, retries with
// exponential backoff, failure propagation, and restart recovery.
import { createHash, randomUUID } from "node:crypto";
import { isAbsolute, relative, resolve } from "node:path";
import type {
  Bot,
  ConversationId,
  ExecutionPlan,
  TaskStatus,
  WorkflowRun,
  WorkflowRunDetails,
  WorkflowTask,
} from "@/lib/shared/types";
import { createApprovalRequest, decideApproval, expireStaleApprovals } from "./approvals";
import { publish } from "./bus";
import { delegateToAgent } from "./collaboration";
import {
  db,
  getApproval,
  getBot,
  getWorkflowRun,
  getWorkflowRunByIdempotencyKey,
  getWorkflowTask,
  listApprovalsForRun,
  listBots,
  listDelegations,
  listWorkflowEvents,
  listWorkflowRuns,
  listWorkflowTasks,
  recordWorkflowEvent,
  saveWorkflowRun,
  saveWorkflowTask,
} from "./db";
import { InputError } from "./errors";
import { inspectGithubRepo, readGithubFile } from "./integrations/github";
import { fetchWebIntel } from "./integrations/web-intel";
import { addMemoryWithProvenance, getScopedMemorySummary } from "./memory-files";
import { DATA_DIR } from "./config";
import { planInstruction } from "./planner";
import { generateTextWithFallback } from "./providers";
import { safeSpreadsheetPath } from "./security";
import { discoverSkillsForTask, formatSkillsForPrompt } from "./skills";
import { analyzeSalesFunnel } from "./spreadsheet";

export const DEFAULT_MAX_CONCURRENCY = 3;
const WORKER_ID = `worker-${process.pid}`;

export type CustomTaskExecutor = (
  task: WorkflowTask,
  bot: Bot,
  upstreamOutputs: Record<string, string>,
  signal: AbortSignal,
) => Promise<string>;

const g = globalThis as unknown as {
  __opencrewbotEngine?: {
    activeLoops: Map<string, Promise<WorkflowRunDetails>>;
    executors: Map<string, CustomTaskExecutor>;
    aborters: Map<string, Set<AbortController>>;
  };
};

const engineState = (g.__opencrewbotEngine ??= {
  activeLoops: new Map(),
  executors: new Map(),
  aborters: new Map(),
});

async function logEvent(runId: string, eventType: string, actor: string, payload: Record<string, unknown> = {}, taskId?: string) {
  await recordWorkflowEvent({
    id: `evt-${randomUUID().slice(0, 10)}`,
    runId,
    taskId,
    eventType,
    actor,
    payload,
    createdAt: new Date().toISOString(),
  });
}

/** Atomic insert-if-absent for a new workflow run (idempotency). */
async function insertRunIfAbsent(run: WorkflowRun): Promise<boolean> {
  const client = await db();
  const res = await client.execute({
    sql: `INSERT INTO workflow_runs (
            id, title, objective, conversation_id, project_id, status, plan_json,
            final_output, error, origin, schedule_id, idempotency_key,
            created_at, started_at, completed_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT DO NOTHING`,
    args: [
      run.id, run.title, run.objective, run.conversationId ?? null, run.projectId ?? null, run.status,
      JSON.stringify(run.plan), run.finalOutput ?? null, run.error ?? null, run.origin, run.scheduleId ?? null,
      run.idempotencyKey ?? null, run.createdAt, run.startedAt ?? null, run.completedAt ?? null, run.updatedAt,
    ],
  });
  return res.rowsAffected === 1;
}

export async function createWorkflowRun(input: {
  instruction: string;
  title?: string;
  conversationId?: ConversationId;
  projectId?: string;
  origin?: WorkflowRun["origin"];
  scheduleId?: string;
  idempotencyKey?: string;
  plan?: ExecutionPlan;
  maxRetries?: number;
}): Promise<WorkflowRunDetails> {
  if (input.idempotencyKey) {
    const existing = await getWorkflowRunByIdempotencyKey(input.idempotencyKey);
    if (existing) return getWorkflowRunDetails(existing.id);
  }

  const bots = await listBots();
  const botMap = new Map(bots.map((b) => [b.id, b]));
  const { plan } = input.plan ? { plan: input.plan } : await planInstruction(input.instruction, { bots });

  const nowIso = new Date().toISOString();
  // Stable id for idempotent keys so concurrent creates converge on one row.
  const runId = input.idempotencyKey
    ? `run-${createHash("sha256").update(`workflow-idempotency:${input.idempotencyKey}`).digest("hex").slice(0, 16)}`
    : `run-${randomUUID().slice(0, 10)}`;
  const run: WorkflowRun = {
    id: runId,
    title: input.title?.trim() || plan.objective.slice(0, 80),
    objective: plan.objective,
    conversationId: input.conversationId,
    projectId: input.projectId,
    status: "RUNNING",
    plan,
    origin: input.origin ?? "manual",
    scheduleId: input.scheduleId,
    idempotencyKey: input.idempotencyKey,
    createdAt: nowIso,
    startedAt: nowIso,
    updatedAt: nowIso,
  };
  // Atomic idempotency: insert-if-absent. Concurrent callers with the same key
  // (or stable id) can't create duplicate runs; loser returns the existing run.
  const runInserted = await insertRunIfAbsent(run);
  if (!runInserted) {
    const existing = await getWorkflowRun(runId);
    return getWorkflowRunDetails(existing!.id);
  }
  await logEvent(runId, "run.created", "chief_of_staff", {
    plannerSource: plan.plannerSource,
    taskCount: plan.tasks.length,
    deliverables: plan.deliverables,
  });

  for (const spec of plan.tasks) {
    const assigned = botMap.get(spec.assignedBotId);
    const hasDeps = spec.dependencies.length > 0;
    const status: TaskStatus = hasDeps ? "BLOCKED" : spec.approvalRequired ? "WAITING_FOR_APPROVAL" : "READY";
    const taskId = `tsk-${randomUUID().slice(0, 10)}`;

    let approvalId: string | undefined;
    if (!hasDeps && spec.approvalRequired) {
      const apr = await createApprovalRequest({
        sourceType: "workflow_task",
        conversationId: input.conversationId,
        runId,
        taskId,
        botId: spec.assignedBotId,
        toolName: spec.taskType,
        category: "external_write",
        actionPreview: spec.approvalReason || `${spec.title}: ${spec.description.slice(0, 180)}`,
        argumentsObj: { taskKey: spec.taskKey, description: spec.description },
        riskLevel: "high",
      });
      approvalId = apr.id;
    }

    const task: WorkflowTask = {
      id: taskId,
      runId,
      taskKey: spec.taskKey,
      title: spec.title,
      description: spec.description,
      assignedBotId: assigned ? assigned.id : bots[0].id,
      taskType: spec.taskType,
      priority: spec.priority,
      complexity: spec.complexity,
      dependencies: spec.dependencies,
      status,
      approvalRequired: spec.approvalRequired,
      approvalStatus: spec.approvalRequired ? "pending" : "none",
      approvalId,
      retryCount: 0,
      maxRetries: input.maxRetries ?? 2,
      timeoutMs: spec.timeoutMs ?? 60_000,
      skills: spec.skills ?? [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await saveWorkflowTask(task);
    await logEvent(
      runId,
      "task.created",
      "chief_of_staff",
      { taskKey: task.taskKey, status: task.status, assignedBotId: task.assignedBotId, dependencies: task.dependencies },
      taskId,
    );
  }

  publish({ type: "workflow-updated", runId, status: run.status });
  return getWorkflowRunDetails(runId);
}

export async function getWorkflowRunDetails(runId: string): Promise<WorkflowRunDetails> {
  const run = await getWorkflowRun(runId);
  if (!run) throw new InputError(`Workflow run "${runId}" not found.`);
  const [tasks, events, approvals, delegations] = await Promise.all([
    listWorkflowTasks(runId),
    listWorkflowEvents(runId),
    listApprovalsForRun(runId),
    listDelegations({ runId }),
  ]);
  return { run, tasks, events, approvals, delegations };
}

/** Promotes BLOCKED tasks whose upstream dependencies have all SUCCEEDED. */
async function advanceDependencies(runId: string): Promise<void> {
  const run = await getWorkflowRun(runId);
  if (!run || run.status === "CANCELLED" || run.status === "PAUSED") return;

  const tasks = await listWorkflowTasks(runId);
  const byKey = new Map(tasks.map((t) => [t.taskKey, t]));
  const nowIso = new Date().toISOString();

  // 1. Propagate failures/cancellations downstream
  let changed = true;
  while (changed) {
    changed = false;
    for (const t of tasks) {
      if (!["PENDING", "BLOCKED", "READY", "WAITING_FOR_APPROVAL"].includes(t.status)) continue;
      const failedDep = t.dependencies.find((d) => {
        const dep = byKey.get(d);
        return dep && (dep.status === "FAILED" || dep.status === "CANCELLED");
      });
      if (failedDep) {
        const dep = byKey.get(failedDep)!;
        t.status = "CANCELLED";
        t.error = `Cancelled because upstream dependency "${failedDep}" ${dep.status.toLowerCase()}.`;
        t.completedAt = nowIso;
        t.updatedAt = nowIso;
        await saveWorkflowTask(t);
        await logEvent(runId, "task.dependency_cancelled", "engine", { dependency: failedDep, upstreamStatus: dep.status }, t.id);
        publish({ type: "task-updated", runId, taskId: t.id, status: "CANCELLED" });
        changed = true;
      }
    }
  }

  // 2. Unblock tasks whose dependencies all succeeded
  for (const t of tasks) {
    if (t.status !== "BLOCKED" && t.status !== "PENDING") continue;
    const allDone = t.dependencies.every((d) => byKey.get(d)?.status === "SUCCEEDED");
    if (!allDone) continue;

    if (t.approvalRequired && t.approvalStatus !== "approved") {
      if (!t.approvalId) {
        const apr = await createApprovalRequest({
          sourceType: "workflow_task",
          conversationId: run.conversationId,
          runId,
          taskId: t.id,
          botId: t.assignedBotId,
          toolName: t.taskType,
          category: "external_write",
          actionPreview: `${t.title}: ${t.description.slice(0, 180)}`,
          argumentsObj: { taskKey: t.taskKey, description: t.description },
          riskLevel: "high",
        });
        t.approvalId = apr.id;
      }
      t.approvalStatus = "pending";
      t.status = "WAITING_FOR_APPROVAL";
      t.updatedAt = nowIso;
      await saveWorkflowTask(t);
      await logEvent(runId, "task.waiting_for_approval", "engine", { approvalId: t.approvalId }, t.id);
      publish({ type: "task-updated", runId, taskId: t.id, status: "WAITING_FOR_APPROVAL" });
    } else {
      t.status = "READY";
      t.updatedAt = nowIso;
      await saveWorkflowTask(t);
      await logEvent(runId, "task.ready", "engine", { taskKey: t.taskKey }, t.id);
      publish({ type: "task-updated", runId, taskId: t.id, status: "READY" });
    }
  }
}

/**
 * Atomically claims up to `limit` READY tasks for `runId` using a SQLite write
 * lock so duplicate workers can never execute the same READY task simultaneously.
 */
async function claimReadyTasks(runId: string, limit: number): Promise<WorkflowTask[]> {
  const client = await db();
  const tasks = (await listWorkflowTasks(runId)).filter((t) => t.status === "READY").slice(0, limit);
  const claimed: WorkflowTask[] = [];

  for (const t of tasks) {
    const now = new Date();
    const nowIso = now.toISOString();
    const leaseExpiresAt = new Date(now.getTime() + Math.max(t.timeoutMs, 30_000) + 15_000).toISOString();
    const attemptId = `att-${randomUUID().slice(0, 8)}`;

    const res = await client.execute({
      sql: `UPDATE workflow_tasks
            SET status = 'RUNNING', lease_owner = ?, lease_expires_at = ?, attempt_id = ?,
                started_at = COALESCE(started_at, ?), updated_at = ?
            WHERE id = ? AND status = 'READY'`,
      args: [WORKER_ID, leaseExpiresAt, attemptId, nowIso, nowIso, t.id],
    });
    if (res.rowsAffected === 1) {
      const fresh = await getWorkflowTask(t.id);
      if (fresh) {
        claimed.push(fresh);
        await logEvent(runId, "task.claimed", WORKER_ID, { attemptId, leaseExpiresAt }, t.id);
        publish({ type: "task-updated", runId, taskId: t.id, status: "RUNNING" });
      }
    }
  }
  return claimed;
}

async function renewTaskLease(taskId: string, attemptId: string, extendMs: number): Promise<void> {
  const nextExp = new Date(Date.now() + extendMs).toISOString();
  await (await db()).execute({
    sql: `UPDATE workflow_tasks SET lease_expires_at = ?, updated_at = ?
          WHERE id = ? AND attempt_id = ? AND status = 'RUNNING'`,
    args: [nextExp, new Date().toISOString(), taskId, attemptId],
  });
}

/**
 * Reclaims stuck RUNNING tasks whose lease expired (worker crash or restart).
 * Respects retry budget; fails and propagates if retries are exhausted.
 */
export async function reapExpiredLeases(runId?: string): Promise<number> {
  const client = await db();
  const nowIso = new Date().toISOString();
  const rows = runId
    ? await client.execute({
        sql: "SELECT id FROM workflow_tasks WHERE run_id = ? AND status = 'RUNNING' AND lease_expires_at <= ?",
        args: [runId, nowIso],
      })
    : await client.execute({
        sql: "SELECT id FROM workflow_tasks WHERE status = 'RUNNING' AND lease_expires_at <= ?",
        args: [nowIso],
      });

  let reaped = 0;
  for (const r of rows.rows) {
    const t = await getWorkflowTask(String(r.id));
    if (!t || t.status !== "RUNNING") continue;
    reaped++;
    if (t.retryCount < t.maxRetries) {
      t.retryCount += 1;
      t.status = "READY";
      t.leaseOwner = undefined;
      t.leaseExpiresAt = undefined;
      t.error = "Recovered after expired worker lease / server restart.";
      t.updatedAt = nowIso;
      await saveWorkflowTask(t);
      await logEvent(t.runId, "task.lease_recovered", "engine:reaper", { retryCount: t.retryCount }, t.id);
      publish({ type: "task-updated", runId: t.runId, taskId: t.id, status: "READY" });
    } else {
      t.status = "FAILED";
      t.leaseOwner = undefined;
      t.leaseExpiresAt = undefined;
      t.error = "Task failed after worker lease expiration and exhausted retries.";
      t.completedAt = nowIso;
      t.updatedAt = nowIso;
      await saveWorkflowTask(t);
      await logEvent(t.runId, "task.lease_failed", "engine:reaper", { retryCount: t.retryCount }, t.id);
      publish({ type: "task-updated", runId: t.runId, taskId: t.id, status: "FAILED" });
    }
  }
  return reaped;
}

/**
 * Default real tool-backed task executor: gathers real web intel, GitHub repo
 * data, CSV/XLSX calculations, scoped memory, skill instructions, and runs
 * live LLM synthesis when configured (or structured evidence synthesis in mock mode).
 */
async function defaultTaskExecutor(
  run: WorkflowRun,
  task: WorkflowTask,
  bot: Bot,
  upstreamOutputs: Record<string, string>,
  signal: AbortSignal,
): Promise<string> {
  if (signal.aborted) throw new Error("Task aborted before execution.");

  // Verify approval gate if task required approval
  if (task.approvalRequired) {
    if (!task.approvalId) throw new Error("Approval required but no approval record attached.");
    const apr = await getApproval(task.approvalId);
    if (!apr || apr.status !== "approved") {
      throw new Error(`Task blocked: approval ${task.approvalId} status is ${apr?.status ?? "missing"}.`);
    }
  }

  const matchedSkills = discoverSkillsForTask(`${task.title} ${task.description}`, bot, task.skills);
  const memory = await getScopedMemorySummary({
    botId: bot.id,
    roomId: run.conversationId?.startsWith("room:") ? run.conversationId.slice(5) : undefined,
    projectId: run.projectId,
  });

  const combinedText = `${run.objective}\n${task.description}\n${task.inputContext ?? ""}`;
  const evidenceSections: string[] = [];

  // 1. Live Web Intelligence when URLs or market/competitor research are present
  const urls = [...new Set([...(combinedText.match(/https?:\/\/[^\s)>\]"']+/g) ?? [])])].filter(
    (u) => !u.includes("github.com/"),
  );
  if (task.taskType === "research" || task.taskType === "competitor_analysis" || urls.length > 0) {
    const targetUrls = urls.length > 0 ? urls.slice(0, 3) : /meetuniversity/i.test(combinedText) ? ["https://www.meetuniversity.com/"] : [];
    for (const u of targetUrls) {
      try {
        const intel = await fetchWebIntel(u, 10_000, signal);
        evidenceSections.push(
          [
            `### Live Web Capture: ${intel.finalUrl}`,
            `- **HTTP Status:** ${intel.status} | **Collected:** ${intel.fetchedAt}`,
            `- **Title:** ${intel.title}`,
            intel.metaDescription ? `- **Description:** ${intel.metaDescription}` : "",
            intel.headings.length ? `- **Key Headings:** ${intel.headings.slice(0, 8).join(" · ")}` : "",
            `- **Excerpt:** ${intel.textExcerpt.slice(0, 900)}`,
          ]
            .filter(Boolean)
            .join("\n"),
        );
      } catch (err) {
        evidenceSections.push(`### Live Web Capture Attempt (${u})\n- Fetch error: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  // 2. Live GitHub Repository Inspection when GitHub repo reference is present
  const ghMatch = combinedText.match(/(?:https?:\/\/github\.com\/|github\s*:\s*|\brepo\s+)([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)/i);
  if (task.taskType === "code_review" || ghMatch) {
    const repoRef = ghMatch?.[1] ?? "Studio1-OSS/OpenCrewBot";
    try {
      const repo = await inspectGithubRepo(repoRef, signal);
      let pkgSummary = "";
      if (repo.treePaths.includes("package.json")) {
        const pkg = await readGithubFile(repoRef, "package.json", undefined, signal).catch(() => null);
        if (pkg) pkgSummary = `\n- **package.json inspected** (${pkg.sha.slice(0, 7)})`;
      }
      evidenceSections.push(
        [
          `### Live GitHub Inspection: ${repo.fullName}`,
          `- **URL:** ${repo.htmlUrl} | **Inspected:** ${repo.inspectedAt}`,
          `- **Language:** ${repo.language ?? "N/A"} | **Stars:** ${repo.stars} | **Forks:** ${repo.forks} | **Open Issues:** ${repo.openIssuesCount}`,
          `- **Default Branch:** ${repo.defaultBranch}`,
          `- **Files Sampled (${repo.treePaths.length}):** ${repo.treePaths.slice(0, 20).join(", ")}`,
          repo.openIssues.length
            ? `- **Recent Open Issues:** ${repo.openIssues
                .slice(0, 5)
                .map((i) => `#${i.number} ${i.title}`)
                .join(" | ")}`
            : "- **Recent Open Issues:** None returned",
          pkgSummary,
        ]
          .filter(Boolean)
          .join("\n"),
      );
    } catch (err) {
      evidenceSections.push(`### GitHub Inspection Attempt (${repoRef})\n- Error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 3. Real CSV/XLSX Spreadsheet Analysis when a file path is referenced
  const fileMatch = combinedText.match(/([a-zA-Z0-9_./:\\-]+\.(?:csv|xlsx))/i);
  if (task.taskType === "data_analysis" || fileMatch) {
    if (fileMatch) {
      try {
        // Workspace-confined spreadsheet read: reject traversal, absolute escape,
        // Windows drive/UNC, and symlink escape; require an existing regular file.
        const stripped = fileMatch[1].replace(/^data[\\/]/i, "");
        const abs = isAbsolute(stripped) ? stripped : resolve(DATA_DIR, stripped);
        const rel = relative(DATA_DIR, abs);
        const candidate = rel === "" || rel.startsWith("..") || isAbsolute(rel) ? stripped : rel;
        const safePath = safeSpreadsheetPath(DATA_DIR, candidate);
        const analysis = analyzeSalesFunnel(safePath);
        evidenceSections.push(analysis.markdownReport);
      } catch (err) {
        evidenceSections.push(`### Spreadsheet Analysis Attempt (${fileMatch[1]})\n- Error: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  // 4. Genuine Multi-Agent Peer Verification on high-complexity or consolidation tasks
  if (task.taskType === "consolidation" && Object.keys(upstreamOutputs).length > 0) {
    const bots = await listBots();
    const reviewer = bots.find((b) => b.id !== bot.id && /ops|analyst|engineer|research/i.test(`${b.title} ${b.description}`));
    if (reviewer) {
      signal.throwIfAborted();
      const delKey = `delegation:${run.id}:${task.id}:${reviewer.id}:verification`;
      const del = await runOperationOnce(delKey, "delegation", () =>
        delegateToAgent({
          runId: run.id,
          conversationId: run.conversationId,
          projectId: run.projectId,
          sourceBotId: bot.id,
          targetBotId: reviewer.id,
          taskId: task.id,
          kind: "verification",
          objective: `Independently verify completeness and flag unsupported claims for: ${run.objective}`,
          context: Object.entries(upstreamOutputs)
            .map(([k, v]) => `[${k}]:\n${v.slice(0, 700)}`)
            .join("\n\n"),
          expectedOutput: "Verification status, gaps noticed, and sign-off note.",
          depth: 1,
          signal,
          idempotencyKey: delKey,
        }),
      );
      if (del.response) {
        evidenceSections.push(`### Independent Peer Verification (${reviewer.name})\n${del.response}`);
      }
    }
  }

  const upstreamText = Object.entries(upstreamOutputs)
    .map(([k, v]) => `#### Upstream [${k}]\n${v}`)
    .join("\n\n");

  const prompt = [
    `Task: ${task.title} (${task.taskKey})`,
    `Description: ${task.description}`,
    task.inputContext ? `Mid-flight Update / Extra Context:\n${task.inputContext}` : "",
    memory.agentMemory.text ? `Agent Memory (${bot.name}):\n${memory.agentMemory.text}` : "",
    memory.projectMemory?.text ? `Shared Project Memory:\n${memory.projectMemory.text}` : "",
    matchedSkills.length ? `Active Skills:\n${formatSkillsForPrompt(matchedSkills)}` : "",
    upstreamText ? `Upstream Task Outputs:\n${upstreamText}` : "",
    evidenceSections.length ? `Tool & Integration Evidence:\n${evidenceSections.join("\n\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const llm = await generateTextWithFallback({
    bot,
    system: `You are ${bot.name} (${bot.title}). ${bot.instructions}\nNever invent data, pricing, or URLs not present in the evidence.`,
    prompt,
    complexity: task.complexity,
    runId: run.id,
    taskId: task.id,
    conversationId: run.conversationId,
    timeoutMs: Math.min(task.timeoutMs, 45_000),
    signal,
  });

  if (llm) {
    return `${llm.text}\n\n---\n_Executed by **${bot.name}** using \`${llm.modelId}\` (${llm.provider}${llm.fallbackUsed ? ", fallback" : ""}) · ${llm.inputTokens + llm.outputTokens} tokens · ${llm.latencyMs}ms_`;
  }

  // Deterministic structured synthesis grounded strictly in collected evidence
  const parts = [
    `## ${task.title} — ${bot.name} (${bot.title})`,
    matchedSkills.length ? `**Skills Loaded:** ${matchedSkills.map((s) => s.name).join(", ")}` : "",
    evidenceSections.length
      ? evidenceSections.join("\n\n")
      : `Completed ${task.taskType} objective: ${task.description}`,
    upstreamText ? `### Consolidated Upstream Inputs\n${upstreamText}` : "",
  ].filter(Boolean);

  if (bot.tools.memory && task.taskType === "consolidation") {
    signal.throwIfAborted(); // no new memory side effect after cancel/timeout
    const memKey = `memory:${run.id}:${task.id}:${bot.id}:consolidation`;
    await runOperationOnce(memKey, "memory", () =>
      addMemoryWithProvenance({
        scope: run.projectId ? "project" : "agent",
        scopeId: run.projectId ?? bot.id,
        section: "Decisions & Outcomes",
        note: `Completed workflow "${run.title}" (${run.id}) with ${Object.keys(upstreamOutputs).length} upstream deliverables.`,
        authorType: "bot",
        authorId: bot.id,
        reason: "Workflow completion summary",
        sourceTaskId: task.id,
        sourceConversationId: run.conversationId,
      }),
    );
  }

  return parts.join("\n\n");
}

/**
 * Executes a workflow run until all tasks settle (SUCCEEDED / FAILED / CANCELLED)
 * or pause on WAITING_FOR_APPROVAL. Respects bounded parallelism & dependencies.
 */
export async function executeWorkflowRun(
  runId: string,
  opts?: { concurrency?: number; executor?: CustomTaskExecutor },
): Promise<WorkflowRunDetails> {
  if (opts?.executor) {
    engineState.executors.set(runId, opts.executor);
  }
  const active = engineState.activeLoops.get(runId);
  if (active) return active;

  const loop = (async (): Promise<WorkflowRunDetails> => {
    const maxConc = opts?.concurrency ?? DEFAULT_MAX_CONCURRENCY;
    try {
      await expireStaleApprovals();
      await reapExpiredLeases(runId);

      for (let tick = 0; tick < 200; tick++) {
        const run = await getWorkflowRun(runId);
        if (!run || run.status === "CANCELLED" || run.status === "PAUSED") break;

        await advanceDependencies(runId);
        const allTasks = await listWorkflowTasks(runId);
        const byKey = new Map(allTasks.map((t) => [t.taskKey, t]));

        const runningCount = allTasks.filter((t) => t.status === "RUNNING").length;
        const availableSlots = Math.max(0, maxConc - runningCount);
        const claimed = availableSlots > 0 ? await claimReadyTasks(runId, availableSlots) : [];

        if (claimed.length === 0) {
          const remaining = await listWorkflowTasks(runId);
          const stillRunning = remaining.some((t) => t.status === "RUNNING");
          const waitingApproval = remaining.some((t) => t.status === "WAITING_FOR_APPROVAL");
          const readyOrBlocked = remaining.some((t) => t.status === "READY" || t.status === "BLOCKED" || t.status === "PENDING");

          if (waitingApproval && !stillRunning) {
            const latestRun = await getWorkflowRun(runId);
            if (latestRun && latestRun.status !== "WAITING_FOR_APPROVAL") {
              latestRun.status = "WAITING_FOR_APPROVAL";
              latestRun.updatedAt = new Date().toISOString();
              await saveWorkflowRun(latestRun);
              await logEvent(runId, "run.waiting_for_approval", "engine");
              publish({ type: "workflow-updated", runId, status: "WAITING_FOR_APPROVAL" });
            }
            break;
          }

          if (!stillRunning && !readyOrBlocked) {
            break; // All tasks terminal!
          }
          await new Promise((r) => setTimeout(r, 50));
          continue;
        }

        // Execute claimed READY tasks concurrently (bounded parallelism)
        await Promise.allSettled(
          claimed.map(async (task) => {
            const bot = (await getBot(task.assignedBotId)) ?? (await listBots())[0];
            const upstream: Record<string, string> = {};
            for (const depKey of task.dependencies) {
              const depTask = byKey.get(depKey);
              if (depTask?.output) upstream[depKey] = depTask.output;
            }

            const ac = new AbortController();
            (engineState.aborters.get(runId) ?? engineState.aborters.set(runId, new Set()).get(runId)!).add(ac);
            const leaseTimer = setInterval(() => {
              if (task.attemptId) void renewTaskLease(task.id, task.attemptId, Math.max(task.timeoutMs, 30_000));
            }, Math.max(5_000, Math.floor(task.timeoutMs / 3)));

            const timeoutTimer = setTimeout(() => ac.abort(), task.timeoutMs);

            let execPromise: Promise<string> | undefined;
            try {
              const customExec = engineState.executors.get(runId) ?? opts?.executor;
              const runLatest = (await getWorkflowRun(runId))!;
              const started = customExec
                ? customExec(task, bot, upstream, ac.signal)
                : defaultTaskExecutor(runLatest, task, bot, upstream, ac.signal);
              execPromise = started;
              // attach a no-op catch so a later rejection can't be unhandled
              started.catch(() => {});

              const output = await Promise.race([
                started,
                new Promise<never>((_, reject) =>
                  ac.signal.addEventListener("abort", () => reject(new Error(`Task "${task.taskKey}" timed out after ${task.timeoutMs}ms`)), {
                    once: true,
                  }),
                ),
              ]);

              // On timeout/cancel, abort + WAIT for the inner promise to settle so
              // no background work or side effects continue after we move on.
              if (ac.signal.aborted) ac.abort();
              await started.catch(() => {});
              if (ac.signal.aborted) throw new Error(`Task "${task.taskKey}" aborted after timeout; not persisting output.`);

              // Re-check task wasn't cancelled mid-flight + attempt not superseded
              const current = await getWorkflowTask(task.id);
              if (!current || current.status === "CANCELLED") return;
              if (task.attemptId && current.attemptId && current.attemptId !== task.attemptId) return;

              const doneAt = new Date().toISOString();
              current.status = "SUCCEEDED";
              current.output = output;
              current.error = undefined;
              current.leaseOwner = undefined;
              current.leaseExpiresAt = undefined;
              current.completedAt = doneAt;
              current.updatedAt = doneAt;
              await saveWorkflowTask(current);
              await logEvent(runId, "task.succeeded", `bot:${bot.id}`, { taskKey: current.taskKey, outputChars: output.length }, current.id);
              publish({ type: "task-updated", runId, taskId: current.id, status: "SUCCEEDED" });
            } catch (error) {
              const current = await getWorkflowTask(task.id);
              if (!current || current.status === "CANCELLED") return;
              const msg = error instanceof Error ? error.message : String(error);
              const nowIso = new Date().toISOString();

              if (current.retryCount < current.maxRetries) {
                current.retryCount += 1;
                current.status = "READY";
                current.error = msg;
                current.leaseOwner = undefined;
                current.leaseExpiresAt = undefined;
                current.updatedAt = nowIso;
                await saveWorkflowTask(current);
                await logEvent(runId, "task.retry_scheduled", "engine", { retryCount: current.retryCount, error: msg }, current.id);
                publish({ type: "task-updated", runId, taskId: current.id, status: "READY" });
                const backoffMs = Math.min(250 * 2 ** (current.retryCount - 1), 3000);
                await new Promise((r) => setTimeout(r, backoffMs));
              } else {
                current.status = "FAILED";
                current.error = msg;
                current.leaseOwner = undefined;
                current.leaseExpiresAt = undefined;
                current.completedAt = nowIso;
                current.updatedAt = nowIso;
                await saveWorkflowTask(current);
                await logEvent(runId, "task.failed", `bot:${bot.id}`, { error: msg, retries: current.retryCount }, current.id);
                publish({ type: "task-updated", runId, taskId: current.id, status: "FAILED" });
              }
            } finally {
              clearTimeout(timeoutTimer);
              clearInterval(leaseTimer);
              engineState.aborters.get(runId)?.delete(ac);
              // drain inner promise; never leave background work running
              if (execPromise) await execPromise.catch(() => {});
            }
          }),
        );
      }

      // Finalize run status & consolidate output if all tasks reached terminal states
      await advanceDependencies(runId);
      const finalRun = await getWorkflowRun(runId);
      const finalTasks = await listWorkflowTasks(runId);

      if (finalRun && finalRun.status !== "CANCELLED" && finalRun.status !== "PAUSED") {
        const anyWaiting = finalTasks.some((t) => t.status === "WAITING_FOR_APPROVAL");
        const anyActive = finalTasks.some((t) => ["PENDING", "BLOCKED", "READY", "RUNNING"].includes(t.status));
        const anyFailed = finalTasks.some((t) => t.status === "FAILED");
        const anyCancelled = finalTasks.some((t) => t.status === "CANCELLED");

        if (anyWaiting) {
          finalRun.status = "WAITING_FOR_APPROVAL";
        } else if (!anyActive) {
          const nowIso = new Date().toISOString();
          finalRun.completedAt = nowIso;
          finalRun.updatedAt = nowIso;
          if (anyFailed) {
            finalRun.status = "FAILED";
            finalRun.error = finalTasks
              .filter((t) => t.status === "FAILED")
              .map((t) => `${t.taskKey}: ${t.error}`)
              .join(" | ");
          } else if (anyCancelled && finalTasks.every((t) => t.status === "CANCELLED")) {
            finalRun.status = "CANCELLED";
          } else {
            finalRun.status = "SUCCEEDED";
          }

          // Build consolidated deliverable from succeeded tasks
          const consolidationTask = finalTasks.find((t) => t.taskType === "consolidation" && t.status === "SUCCEEDED");
          finalRun.finalOutput =
            consolidationTask?.output ??
            finalTasks
              .filter((t) => t.output)
              .map((t) => `## ${t.title}\n${t.output}`)
              .join("\n\n---\n\n");

          await saveWorkflowRun(finalRun);
          await logEvent(runId, `run.${finalRun.status.toLowerCase()}`, "engine", {
            succeeded: finalTasks.filter((t) => t.status === "SUCCEEDED").length,
            failed: finalTasks.filter((t) => t.status === "FAILED").length,
            cancelled: finalTasks.filter((t) => t.status === "CANCELLED").length,
          });
          publish({ type: "workflow-updated", runId, status: finalRun.status });
        }
      }

      return getWorkflowRunDetails(runId);
    } finally {
      engineState.activeLoops.delete(runId);
    }
  })();

  engineState.activeLoops.set(runId, loop);
  return loop;
}

/**
 * Operation-level idempotency: run `fn` at most once per `key`. Concurrent or
 * retried callers receive the stored result; `fn` failure releases the claim.
 */
export async function runOperationOnce<T>(key: string, kind: string, fn: () => Promise<T>): Promise<T> {
  const client = await db();
  const now = new Date().toISOString();
  const claim = await client.execute({
    sql: `INSERT INTO operation_idempotency (key, kind, status, created_at, updated_at) VALUES (?, ?, 'in_progress', ?, ?)
          ON CONFLICT(key) DO NOTHING`,
    args: [key, kind, now, now],
  });
  if (claim.rowsAffected !== 1) {
    for (let i = 0; i < 50; i++) {
      const row = (await client.execute({ sql: "SELECT status, result_json FROM operation_idempotency WHERE key = ?", args: [key] })).rows[0];
      if (row?.status === "done") return JSON.parse(String(row.result_json ?? "null")) as T;
      if (!row) break;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new InputError(`Operation "${key}" already in progress.`);
  }
  try {
    const result = await fn();
    await client.execute({ sql: "UPDATE operation_idempotency SET status = 'done', result_json = ?, updated_at = ? WHERE key = ?", args: [JSON.stringify(result ?? null), new Date().toISOString(), key] });
    return result;
  } catch (err) {
    await client.execute({ sql: "DELETE FROM operation_idempotency WHERE key = ?", args: [key] }).catch(() => {});
    throw err;
  }
}

export async function cancelWorkflowRun(runId: string, actor = "owner", reason = "Cancelled by user"): Promise<WorkflowRunDetails> {
  const run = await getWorkflowRun(runId);
  if (!run) throw new InputError(`Workflow run "${runId}" not found.`);
  // abort in-flight work so no new side effects occur after cancellation
  engineState.aborters.get(runId)?.forEach((ac: AbortController) => ac.abort());
  const nowIso = new Date().toISOString();

  run.status = "CANCELLED";
  run.error = reason;
  run.completedAt = nowIso;
  run.updatedAt = nowIso;
  await saveWorkflowRun(run);

  const tasks = await listWorkflowTasks(runId);
  for (const t of tasks) {
    if (["PENDING", "BLOCKED", "READY", "RUNNING", "WAITING_FOR_APPROVAL"].includes(t.status)) {
      if (t.approvalId && t.approvalStatus === "pending") {
        await decideApproval(t.approvalId, "cancelled", actor, reason).catch(() => {});
      }
      t.status = "CANCELLED";
      t.error = reason;
      t.leaseOwner = undefined;
      t.leaseExpiresAt = undefined;
      t.completedAt = nowIso;
      t.updatedAt = nowIso;
      await saveWorkflowTask(t);
      publish({ type: "task-updated", runId, taskId: t.id, status: "CANCELLED" });
    }
  }

  await logEvent(runId, "run.cancelled", actor, { reason });
  publish({ type: "workflow-updated", runId, status: "CANCELLED" });
  return getWorkflowRunDetails(runId);
}

export async function cancelWorkflowTask(taskId: string, actor = "owner", reason = "Task cancelled"): Promise<WorkflowRunDetails> {
  const task = await getWorkflowTask(taskId);
  if (!task) throw new InputError(`Task "${taskId}" not found.`);
  const nowIso = new Date().toISOString();
  if (task.approvalId && task.approvalStatus === "pending") {
    await decideApproval(task.approvalId, "cancelled", actor, reason).catch(() => {});
  }
  task.status = "CANCELLED";
  task.error = reason;
  task.leaseOwner = undefined;
  task.leaseExpiresAt = undefined;
  task.completedAt = nowIso;
  task.updatedAt = nowIso;
  await saveWorkflowTask(task);
  await logEvent(task.runId, "task.cancelled", actor, { reason }, task.id);
  publish({ type: "task-updated", runId: task.runId, taskId: task.id, status: "CANCELLED" });
  await advanceDependencies(task.runId);
  return getWorkflowRunDetails(task.runId);
}

/** Safely updates remaining tasks mid-flight when the user sends a new instruction during execution. */
export async function injectMidFlightInstruction(
  runId: string,
  instruction: string,
  opts?: { cancelPendingKeys?: string[] },
): Promise<WorkflowRunDetails> {
  const run = await getWorkflowRun(runId);
  if (!run) throw new InputError(`Workflow run "${runId}" not found.`);
  const nowIso = new Date().toISOString();
  const tasks = await listWorkflowTasks(runId);

  if (opts?.cancelPendingKeys?.length) {
    for (const t of tasks) {
      if (opts.cancelPendingKeys.includes(t.taskKey) && ["PENDING", "BLOCKED", "READY", "WAITING_FOR_APPROVAL"].includes(t.status)) {
        await cancelWorkflowTask(t.id, "owner", `Superseded by mid-flight instruction: ${instruction}`);
      }
    }
  }

  const freshTasks = await listWorkflowTasks(runId);
  for (const t of freshTasks) {
    if (["PENDING", "BLOCKED", "READY"].includes(t.status)) {
      t.inputContext = [t.inputContext, `[Mid-flight instruction (${nowIso})]: ${instruction}`].filter(Boolean).join("\n");
      t.updatedAt = nowIso;
      await saveWorkflowTask(t);
    }
  }

  run.objective = `${run.objective}\n[Updated ${nowIso}]: ${instruction}`;
  run.updatedAt = nowIso;
  await saveWorkflowRun(run);
  await logEvent(runId, "run.instruction_injected", "owner", { instruction, cancelledKeys: opts?.cancelPendingKeys ?? [] });
  publish({ type: "workflow-updated", runId, status: run.status });
  return getWorkflowRunDetails(runId);
}

/**
 * Called on server boot to recover interrupted runs & expired leases safely
 * without duplicating completed tasks.
 */
export async function recoverInterruptedRuns(): Promise<{ reapedTasks: number; resumedRuns: string[] }> {
  await expireStaleApprovals();
  const reapedTasks = await reapExpiredLeases();
  const runs = await listWorkflowRuns(100);
  const resumedRuns: string[] = [];

  for (const run of runs) {
    if (run.status === "RUNNING" || run.status === "PLANNING") {
      const tasks = await listWorkflowTasks(run.id);
      // Reclaim any RUNNING tasks from a previous PID immediately on boot
      for (const t of tasks) {
        if (t.status === "RUNNING" && t.leaseOwner !== WORKER_ID) {
          if (t.retryCount < t.maxRetries) {
            t.retryCount += 1;
            t.status = "READY";
            t.leaseOwner = undefined;
            t.leaseExpiresAt = undefined;
            t.error = "Reclaimed on server restart.";
            t.updatedAt = new Date().toISOString();
            await saveWorkflowTask(t);
            await logEvent(run.id, "task.restart_recovered", "engine:boot", { retryCount: t.retryCount }, t.id);
          } else {
            t.status = "FAILED";
            t.error = "Interrupted on restart with retries exhausted.";
            t.completedAt = new Date().toISOString();
            t.updatedAt = new Date().toISOString();
            await saveWorkflowTask(t);
            await logEvent(run.id, "task.restart_failed", "engine:boot", {}, t.id);
          }
        }
      }
      await advanceDependencies(run.id);
      resumedRuns.push(run.id);
      void executeWorkflowRun(run.id).catch(() => {});
    }
  }

  return { reapedTasks, resumedRuns };
}
