// App storage: bots, rooms, chat transcripts, durable workflow runs/tasks,
// approvals, delegations, memory provenance, schedules, and model usage.
import { createClient, type Client } from "@libsql/client";
import { APP_DB_URL } from "./config";
import { CURRENT_SCHEMA_VERSION, runMigrations } from "./migrations";
import type {
  ApprovalAuditEntry,
  ApprovalRequest,
  ApprovalStatus,
  Bot,
  ChatMessage,
  ConversationId,
  DelegationRecord,
  ExecutionPlan,
  MemoryRecord,
  MemoryScope,
  ModelUsageEntry,
  Room,
  ScheduledWorkflow,
  TaskComplexity,
  TaskStatus,
  WorkflowEvent,
  WorkflowRun,
  WorkflowRunStatus,
  WorkflowTask,
} from "@/lib/shared/types";

const g = globalThis as unknown as { __opencrewbotDb?: { url: string; schema?: number; client: Promise<Client> } };

async function open(): Promise<Client> {
  const client = createClient({ url: APP_DB_URL });
  await runMigrations(client);
  return client;
}

export function db(): Promise<Client> {
  const cached = g.__opencrewbotDb;
  if (cached?.url === APP_DB_URL && cached.schema === CURRENT_SCHEMA_VERSION) return cached.client;
  const stale = cached && "client" in cached ? cached.client : (cached as unknown as Promise<Client> | undefined);
  void stale?.then((c) => c.close()).catch(() => {});
  const client = open();
  g.__opencrewbotDb = { url: APP_DB_URL, schema: CURRENT_SCHEMA_VERSION, client };
  return client;
}

export async function appliedMigrations(): Promise<Array<{ version: number; name: string; appliedAt: string }>> {
  const rows = await (await db()).execute("SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC");
  return rows.rows.map((r) => ({
    version: Number(r.version),
    name: String(r.name),
    appliedAt: String(r.applied_at),
  }));
}

// ── settings (small JSON values) ────────────────────────────────────────

export async function getSetting<T>(key: string): Promise<T | undefined> {
  const rows = await (await db()).execute({ sql: "SELECT data FROM settings WHERE key = ?", args: [key] });
  return rows.rows[0] ? (JSON.parse(String(rows.rows[0].data)) as T) : undefined;
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  await (await db()).execute({
    sql: "INSERT INTO settings (key, data) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data",
    args: [key, JSON.stringify(value)],
  });
}

// ── bots ────────────────────────────────────────────────────────────────

/** Fill in fields added after a bot was saved, so older rows keep working. */
export function normalizeBot(raw: Bot): Bot {
  return {
    ...raw,
    connections: raw.connections ?? [],
    skills: raw.skills ?? [],
    capabilities: raw.capabilities ?? [],
    fallbackModels: raw.fallbackModels ?? [],
    autoRouteModel: raw.autoRouteModel ?? false,
    approval: raw.approval ?? "ask",
  };
}

export async function listBots(): Promise<Bot[]> {
  const rows = await (await db()).execute("SELECT data FROM bots");
  return rows.rows
    .map((r) => normalizeBot(JSON.parse(String(r.data)) as Bot))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function getBot(id: string): Promise<Bot | null> {
  const rows = await (await db()).execute({ sql: "SELECT data FROM bots WHERE id = ?", args: [id] });
  return rows.rows[0] ? normalizeBot(JSON.parse(String(rows.rows[0].data)) as Bot) : null;
}

export async function saveBot(bot: Bot): Promise<void> {
  await (await db()).execute({
    sql: "INSERT INTO bots (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data",
    args: [bot.id, JSON.stringify(normalizeBot(bot))],
  });
}

export async function deleteBotRow(id: string): Promise<void> {
  await (await db()).execute({ sql: "DELETE FROM bots WHERE id = ?", args: [id] });
}

// ── rooms ───────────────────────────────────────────────────────────────

export async function listRooms(): Promise<Room[]> {
  const rows = await (await db()).execute("SELECT data FROM rooms");
  return rows.rows
    .map((r) => JSON.parse(String(r.data)) as Room)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function getRoom(id: string): Promise<Room | null> {
  const rows = await (await db()).execute({ sql: "SELECT data FROM rooms WHERE id = ?", args: [id] });
  return rows.rows[0] ? (JSON.parse(String(rows.rows[0].data)) as Room) : null;
}

export async function saveRoom(room: Room): Promise<void> {
  await (await db()).execute({
    sql: "INSERT INTO rooms (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data",
    args: [room.id, JSON.stringify(room)],
  });
}

export async function deleteRoomRow(id: string): Promise<void> {
  await (await db()).execute({ sql: "DELETE FROM rooms WHERE id = ?", args: [id] });
}

// ── messages ────────────────────────────────────────────────────────────

export async function saveMessage(message: ChatMessage): Promise<void> {
  await (await db()).execute({
    sql: `INSERT INTO messages (id, conversation_id, created_at, data) VALUES (?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET data = excluded.data`,
    args: [message.id, message.conversationId, message.createdAt, JSON.stringify(message)],
  });
}

export async function listMessages(conversationId: ConversationId, limit = 200): Promise<ChatMessage[]> {
  const rows = await (await db()).execute({
    sql: `SELECT data FROM (
            SELECT data, created_at FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT ?
          ) ORDER BY created_at ASC`,
    args: [conversationId, limit],
  });
  return rows.rows.map((r) => JSON.parse(String(r.data)) as ChatMessage);
}

export async function clearMessages(conversationId: ConversationId): Promise<void> {
  await (await db()).execute({ sql: "DELETE FROM messages WHERE conversation_id = ?", args: [conversationId] });
}

export async function lastMessages(): Promise<Map<ConversationId, ChatMessage>> {
  const rows = await (await db()).execute(
    `SELECT m.data FROM messages m
     JOIN (SELECT conversation_id, MAX(created_at) AS latest FROM messages GROUP BY conversation_id) l
       ON m.conversation_id = l.conversation_id AND m.created_at = l.latest`,
  );
  const out = new Map<ConversationId, ChatMessage>();
  for (const r of rows.rows) {
    const m = JSON.parse(String(r.data)) as ChatMessage;
    out.set(m.conversationId, m);
  }
  return out;
}

export async function unreadCounts(): Promise<Map<ConversationId, number>> {
  const rows = await (await db()).execute(
    `SELECT m.conversation_id AS id, COUNT(*) AS n FROM messages m
     LEFT JOIN conversations c ON c.id = m.conversation_id
     WHERE m.created_at > COALESCE(c.last_read_at, '') AND m.data NOT LIKE '%"role":"user"%'
     GROUP BY m.conversation_id`,
  );
  return new Map(rows.rows.map((r) => [String(r.id), Number(r.n)]));
}

export async function markRead(conversationId: ConversationId): Promise<void> {
  await (await db()).execute({
    sql: `INSERT INTO conversations (id, last_read_at) VALUES (?, ?)
          ON CONFLICT(id) DO UPDATE SET last_read_at = excluded.last_read_at`,
    args: [conversationId, new Date().toISOString()],
  });
}

export async function conversationGeneration(conversationId: ConversationId): Promise<number> {
  const rows = await (await db()).execute({
    sql: "SELECT generation FROM conversations WHERE id = ?",
    args: [conversationId],
  });
  return rows.rows[0] ? Number(rows.rows[0].generation) : 0;
}

export async function bumpGeneration(conversationId: ConversationId): Promise<number> {
  await (await db()).execute({
    sql: `INSERT INTO conversations (id, generation) VALUES (?, 1)
          ON CONFLICT(id) DO UPDATE SET generation = generation + 1`,
    args: [conversationId],
  });
  return conversationGeneration(conversationId);
}

// ── durable workflow runs & tasks ───────────────────────────────────────

function rowToRun(r: Record<string, unknown>): WorkflowRun {
  return {
    id: String(r.id),
    title: String(r.title),
    objective: String(r.objective),
    conversationId: r.conversation_id ? String(r.conversation_id) : undefined,
    projectId: r.project_id ? String(r.project_id) : undefined,
    status: String(r.status) as WorkflowRunStatus,
    plan: JSON.parse(String(r.plan_json)) as ExecutionPlan,
    finalOutput: r.final_output ? String(r.final_output) : undefined,
    error: r.error ? String(r.error) : undefined,
    origin: String(r.origin) as WorkflowRun["origin"],
    scheduleId: r.schedule_id ? String(r.schedule_id) : undefined,
    idempotencyKey: r.idempotency_key ? String(r.idempotency_key) : undefined,
    createdAt: String(r.created_at),
    startedAt: r.started_at ? String(r.started_at) : undefined,
    completedAt: r.completed_at ? String(r.completed_at) : undefined,
    updatedAt: String(r.updated_at),
  };
}

function rowToTask(r: Record<string, unknown>): WorkflowTask {
  return {
    id: String(r.id),
    runId: String(r.run_id),
    taskKey: String(r.task_key),
    title: String(r.title),
    description: String(r.description),
    assignedBotId: String(r.assigned_bot_id),
    taskType: String(r.task_type),
    priority: Number(r.priority),
    complexity: String(r.complexity) as TaskComplexity,
    dependencies: JSON.parse(String(r.dependencies_json || "[]")) as string[],
    status: String(r.status) as TaskStatus,
    approvalRequired: Boolean(Number(r.approval_required)),
    approvalStatus: String(r.approval_status) as WorkflowTask["approvalStatus"],
    approvalId: r.approval_id ? String(r.approval_id) : undefined,
    retryCount: Number(r.retry_count),
    maxRetries: Number(r.max_retries),
    timeoutMs: Number(r.timeout_ms),
    leaseOwner: r.lease_owner ? String(r.lease_owner) : undefined,
    leaseExpiresAt: r.lease_expires_at ? String(r.lease_expires_at) : undefined,
    attemptId: r.attempt_id ? String(r.attempt_id) : undefined,
    inputContext: r.input_context ? String(r.input_context) : undefined,
    output: r.output ? String(r.output) : undefined,
    error: r.error ? String(r.error) : undefined,
    skills: JSON.parse(String(r.skills_json || "[]")) as string[],
    createdAt: String(r.created_at),
    startedAt: r.started_at ? String(r.started_at) : undefined,
    completedAt: r.completed_at ? String(r.completed_at) : undefined,
    updatedAt: String(r.updated_at),
  };
}

export async function saveWorkflowRun(run: WorkflowRun): Promise<void> {
  await (await db()).execute({
    sql: `INSERT INTO workflow_runs (
            id, title, objective, conversation_id, project_id, status, plan_json,
            final_output, error, origin, schedule_id, idempotency_key,
            created_at, started_at, completed_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            objective = excluded.objective,
            status = excluded.status,
            plan_json = excluded.plan_json,
            final_output = excluded.final_output,
            error = excluded.error,
            started_at = excluded.started_at,
            completed_at = excluded.completed_at,
            updated_at = excluded.updated_at`,
    args: [
      run.id,
      run.title,
      run.objective,
      run.conversationId ?? null,
      run.projectId ?? null,
      run.status,
      JSON.stringify(run.plan),
      run.finalOutput ?? null,
      run.error ?? null,
      run.origin,
      run.scheduleId ?? null,
      run.idempotencyKey ?? null,
      run.createdAt,
      run.startedAt ?? null,
      run.completedAt ?? null,
      run.updatedAt,
    ],
  });
}

export async function getWorkflowRun(id: string): Promise<WorkflowRun | null> {
  const rows = await (await db()).execute({ sql: "SELECT * FROM workflow_runs WHERE id = ?", args: [id] });
  return rows.rows[0] ? rowToRun(rows.rows[0] as unknown as Record<string, unknown>) : null;
}

export async function getWorkflowRunByIdempotencyKey(key: string): Promise<WorkflowRun | null> {
  const rows = await (await db()).execute({ sql: "SELECT * FROM workflow_runs WHERE idempotency_key = ?", args: [key] });
  return rows.rows[0] ? rowToRun(rows.rows[0] as unknown as Record<string, unknown>) : null;
}

export async function listWorkflowRuns(limit = 50): Promise<WorkflowRun[]> {
  const rows = await (await db()).execute({ sql: "SELECT * FROM workflow_runs ORDER BY created_at DESC LIMIT ?", args: [limit] });
  return rows.rows.map((r) => rowToRun(r as unknown as Record<string, unknown>));
}

export async function saveWorkflowTask(task: WorkflowTask): Promise<void> {
  await (await db()).execute({
    sql: `INSERT INTO workflow_tasks (
            id, run_id, task_key, title, description, assigned_bot_id, task_type,
            priority, complexity, dependencies_json, status, approval_required,
            approval_status, approval_id, retry_count, max_retries, timeout_ms,
            lease_owner, lease_expires_at, attempt_id, input_context, output, error,
            skills_json, created_at, started_at, completed_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            assigned_bot_id = excluded.assigned_bot_id,
            description = excluded.description,
            priority = excluded.priority,
            dependencies_json = excluded.dependencies_json,
            status = excluded.status,
            approval_required = excluded.approval_required,
            approval_status = excluded.approval_status,
            approval_id = excluded.approval_id,
            retry_count = excluded.retry_count,
            lease_owner = excluded.lease_owner,
            lease_expires_at = excluded.lease_expires_at,
            attempt_id = excluded.attempt_id,
            input_context = excluded.input_context,
            output = excluded.output,
            error = excluded.error,
            skills_json = excluded.skills_json,
            started_at = excluded.started_at,
            completed_at = excluded.completed_at,
            updated_at = excluded.updated_at`,
    args: [
      task.id,
      task.runId,
      task.taskKey,
      task.title,
      task.description,
      task.assignedBotId,
      task.taskType,
      task.priority,
      task.complexity,
      JSON.stringify(task.dependencies),
      task.status,
      task.approvalRequired ? 1 : 0,
      task.approvalStatus,
      task.approvalId ?? null,
      task.retryCount,
      task.maxRetries,
      task.timeoutMs,
      task.leaseOwner ?? null,
      task.leaseExpiresAt ?? null,
      task.attemptId ?? null,
      task.inputContext ?? null,
      task.output ?? null,
      task.error ?? null,
      JSON.stringify(task.skills),
      task.createdAt,
      task.startedAt ?? null,
      task.completedAt ?? null,
      task.updatedAt,
    ],
  });
}

export async function getWorkflowTask(id: string): Promise<WorkflowTask | null> {
  const rows = await (await db()).execute({ sql: "SELECT * FROM workflow_tasks WHERE id = ?", args: [id] });
  return rows.rows[0] ? rowToTask(rows.rows[0] as unknown as Record<string, unknown>) : null;
}

export async function listWorkflowTasks(runId: string): Promise<WorkflowTask[]> {
  const rows = await (await db()).execute({
    sql: "SELECT * FROM workflow_tasks WHERE run_id = ? ORDER BY priority DESC, created_at ASC",
    args: [runId],
  });
  return rows.rows.map((r) => rowToTask(r as unknown as Record<string, unknown>));
}

export async function listActiveTasksForBot(botId: string): Promise<WorkflowTask[]> {
  const rows = await (await db()).execute({
    sql: "SELECT * FROM workflow_tasks WHERE assigned_bot_id = ? AND status IN ('PENDING','BLOCKED','READY','RUNNING','WAITING_FOR_APPROVAL')",
    args: [botId],
  });
  return rows.rows.map((r) => rowToTask(r as unknown as Record<string, unknown>));
}

export async function recordWorkflowEvent(event: WorkflowEvent): Promise<void> {
  await (await db()).execute({
    sql: "INSERT INTO workflow_events (id, run_id, task_id, event_type, actor, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    args: [event.id, event.runId, event.taskId ?? null, event.eventType, event.actor, JSON.stringify(event.payload), event.createdAt],
  });
}

export async function listWorkflowEvents(runId: string): Promise<WorkflowEvent[]> {
  const rows = await (await db()).execute({
    sql: "SELECT * FROM workflow_events WHERE run_id = ? ORDER BY created_at ASC",
    args: [runId],
  });
  return rows.rows.map((r) => ({
    id: String(r.id),
    runId: String(r.run_id),
    taskId: r.task_id ? String(r.task_id) : undefined,
    eventType: String(r.event_type),
    actor: String(r.actor),
    payload: JSON.parse(String(r.payload_json || "{}")) as Record<string, unknown>,
    createdAt: String(r.created_at),
  }));
}

// ── approvals & security audit ──────────────────────────────────────────

function rowToApproval(r: Record<string, unknown>): ApprovalRequest {
  return {
    id: String(r.id),
    sourceType: String(r.source_type) as ApprovalRequest["sourceType"],
    conversationId: r.conversation_id ? String(r.conversation_id) : undefined,
    runId: r.run_id ? String(r.run_id) : undefined,
    taskId: r.task_id ? String(r.task_id) : undefined,
    botId: String(r.bot_id),
    toolCallId: r.tool_call_id ? String(r.tool_call_id) : undefined,
    toolName: String(r.tool_name),
    category: String(r.category),
    actionPreview: String(r.action_preview),
    argumentsJson: String(r.arguments_json || "{}"),
    actionFingerprint: r.action_fingerprint ? String(r.action_fingerprint) : undefined,
    riskLevel: String(r.risk_level) as ApprovalRequest["riskLevel"],
    status: String(r.status) as ApprovalStatus,
    actor: r.actor ? String(r.actor) : undefined,
    reason: r.reason ? String(r.reason) : undefined,
    expiresAt: String(r.expires_at),
    createdAt: String(r.created_at),
    decidedAt: r.decided_at ? String(r.decided_at) : undefined,
    executedAt: r.executed_at ? String(r.executed_at) : undefined,
  };
}

export async function saveApproval(a: ApprovalRequest): Promise<void> {
  await (await db()).execute({
    sql: `INSERT INTO approvals (
            id, source_type, conversation_id, run_id, task_id, bot_id, tool_call_id,
            tool_name, category, action_preview, arguments_json, action_fingerprint, risk_level, status,
            actor, reason, expires_at, created_at, decided_at, executed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            status = excluded.status,
            actor = excluded.actor,
            reason = excluded.reason,
            decided_at = excluded.decided_at,
            executed_at = excluded.executed_at`,
    args: [
      a.id,
      a.sourceType,
      a.conversationId ?? null,
      a.runId ?? null,
      a.taskId ?? null,
      a.botId,
      a.toolCallId ?? null,
      a.toolName,
      a.category,
      a.actionPreview,
      a.argumentsJson,
      a.actionFingerprint ?? null,
      a.riskLevel,
      a.status,
      a.actor ?? null,
      a.reason ?? null,
      a.expiresAt,
      a.createdAt,
      a.decidedAt ?? null,
      a.executedAt ?? null,
    ],
  });
}

export async function getApproval(id: string): Promise<ApprovalRequest | null> {
  const rows = await (await db()).execute({ sql: "SELECT * FROM approvals WHERE id = ?", args: [id] });
  return rows.rows[0] ? rowToApproval(rows.rows[0] as unknown as Record<string, unknown>) : null;
}

export async function listApprovals(status?: ApprovalStatus): Promise<ApprovalRequest[]> {
  const rows = status
    ? await (await db()).execute({ sql: "SELECT * FROM approvals WHERE status = ? ORDER BY created_at DESC LIMIT 200", args: [status] })
    : await (await db()).execute("SELECT * FROM approvals ORDER BY created_at DESC LIMIT 200");
  return rows.rows.map((r) => rowToApproval(r as unknown as Record<string, unknown>));
}

export async function listApprovalsForRun(runId: string): Promise<ApprovalRequest[]> {
  const rows = await (await db()).execute({ sql: "SELECT * FROM approvals WHERE run_id = ? ORDER BY created_at DESC", args: [runId] });
  return rows.rows.map((r) => rowToApproval(r as unknown as Record<string, unknown>));
}

export async function addApprovalAudit(entry: ApprovalAuditEntry): Promise<void> {
  await (await db()).execute({
    sql: "INSERT INTO approval_audit (id, approval_id, event_type, actor, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    args: [entry.id, entry.approvalId, entry.eventType, entry.actor, JSON.stringify(entry.details), entry.createdAt],
  });
}

export async function listApprovalAudit(approvalId?: string): Promise<ApprovalAuditEntry[]> {
  const rows = approvalId
    ? await (await db()).execute({ sql: "SELECT * FROM approval_audit WHERE approval_id = ? ORDER BY created_at ASC", args: [approvalId] })
    : await (await db()).execute("SELECT * FROM approval_audit ORDER BY created_at DESC LIMIT 200");
  return rows.rows.map((r) => ({
    id: String(r.id),
    approvalId: String(r.approval_id),
    eventType: String(r.event_type),
    actor: String(r.actor),
    details: JSON.parse(String(r.details_json || "{}")) as Record<string, unknown>,
    createdAt: String(r.created_at),
  }));
}

// ── delegations ─────────────────────────────────────────────────────────

function rowToDelegation(r: Record<string, unknown>): DelegationRecord {
  return {
    id: String(r.id),
    runId: r.run_id ? String(r.run_id) : undefined,
    conversationId: r.conversation_id ? String(r.conversation_id) : undefined,
    sourceBotId: String(r.source_bot_id),
    targetBotId: String(r.target_bot_id),
    taskId: r.task_id ? String(r.task_id) : undefined,
    kind: String(r.kind) as DelegationRecord["kind"],
    objective: String(r.objective),
    context: String(r.context),
    expectedOutput: String(r.expected_output),
    timeoutMs: Number(r.timeout_ms),
    depth: Number(r.depth),
    status: String(r.status) as DelegationRecord["status"],
    response: r.response ? String(r.response) : undefined,
    error: r.error ? String(r.error) : undefined,
    createdAt: String(r.created_at),
    completedAt: r.completed_at ? String(r.completed_at) : undefined,
  };
}

export async function saveDelegation(d: DelegationRecord): Promise<void> {
  await (await db()).execute({
    sql: `INSERT INTO delegations (
            id, run_id, conversation_id, source_bot_id, target_bot_id, task_id,
            kind, objective, context, expected_output, timeout_ms, depth, status,
            response, error, created_at, completed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            status = excluded.status,
            response = excluded.response,
            error = excluded.error,
            completed_at = excluded.completed_at`,
    args: [
      d.id,
      d.runId ?? null,
      d.conversationId ?? null,
      d.sourceBotId,
      d.targetBotId,
      d.taskId ?? null,
      d.kind,
      d.objective,
      d.context,
      d.expectedOutput,
      d.timeoutMs,
      d.depth,
      d.status,
      d.response ?? null,
      d.error ?? null,
      d.createdAt,
      d.completedAt ?? null,
    ],
  });
}

export async function listDelegations(filter?: { runId?: string; conversationId?: string }): Promise<DelegationRecord[]> {
  if (filter?.runId) {
    const rows = await (await db()).execute({ sql: "SELECT * FROM delegations WHERE run_id = ? ORDER BY created_at ASC", args: [filter.runId] });
    return rows.rows.map((r) => rowToDelegation(r as unknown as Record<string, unknown>));
  }
  if (filter?.conversationId) {
    const rows = await (await db()).execute({ sql: "SELECT * FROM delegations WHERE conversation_id = ? ORDER BY created_at ASC", args: [filter.conversationId] });
    return rows.rows.map((r) => rowToDelegation(r as unknown as Record<string, unknown>));
  }
  const rows = await (await db()).execute("SELECT * FROM delegations ORDER BY created_at DESC LIMIT 200");
  return rows.rows.map((r) => rowToDelegation(r as unknown as Record<string, unknown>));
}

// ── memory provenance records ───────────────────────────────────────────

function rowToMemoryRecord(r: Record<string, unknown>): MemoryRecord {
  return {
    id: String(r.id),
    scope: String(r.scope) as MemoryScope,
    scopeId: String(r.scope_id),
    section: String(r.section),
    content: String(r.content),
    authorType: String(r.author_type) as MemoryRecord["authorType"],
    authorId: String(r.author_id),
    reason: String(r.reason),
    sourceTaskId: r.source_task_id ? String(r.source_task_id) : undefined,
    sourceConversationId: r.source_conversation_id ? String(r.source_conversation_id) : undefined,
    supersedesId: r.supersedes_id ? String(r.supersedes_id) : undefined,
    status: String(r.status) as MemoryRecord["status"],
    edited: Boolean(Number(r.edited)),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export async function saveMemoryRecord(m: MemoryRecord): Promise<void> {
  await (await db()).execute({
    sql: `INSERT INTO memory_records (
            id, scope, scope_id, section, content, author_type, author_id,
            reason, source_task_id, source_conversation_id, supersedes_id,
            status, edited, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            section = excluded.section,
            content = excluded.content,
            reason = excluded.reason,
            supersedes_id = excluded.supersedes_id,
            status = excluded.status,
            edited = excluded.edited,
            updated_at = excluded.updated_at`,
    args: [
      m.id,
      m.scope,
      m.scopeId,
      m.section,
      m.content,
      m.authorType,
      m.authorId,
      m.reason,
      m.sourceTaskId ?? null,
      m.sourceConversationId ?? null,
      m.supersedesId ?? null,
      m.status,
      m.edited ? 1 : 0,
      m.createdAt,
      m.updatedAt,
    ],
  });
}

export async function listMemoryRecords(scope: MemoryScope, scopeId: string, includeSuperseded = false): Promise<MemoryRecord[]> {
  const rows = includeSuperseded
    ? await (await db()).execute({
        sql: "SELECT * FROM memory_records WHERE scope = ? AND scope_id = ? ORDER BY created_at ASC",
        args: [scope, scopeId],
      })
    : await (await db()).execute({
        sql: "SELECT * FROM memory_records WHERE scope = ? AND scope_id = ? AND status = 'active' ORDER BY created_at ASC",
        args: [scope, scopeId],
      });
  return rows.rows.map((r) => rowToMemoryRecord(r as unknown as Record<string, unknown>));
}

// ── schedules ───────────────────────────────────────────────────────────

function rowToSchedule(r: Record<string, unknown>): ScheduledWorkflow {
  return {
    id: String(r.id),
    name: String(r.name),
    description: String(r.description),
    cronExpr: r.cron_expr ? String(r.cron_expr) : undefined,
    intervalMs: r.interval_ms !== null && r.interval_ms !== undefined ? Number(r.interval_ms) : undefined,
    instruction: String(r.instruction),
    roomId: r.room_id ? String(r.room_id) : undefined,
    botId: r.bot_id ? String(r.bot_id) : undefined,
    enabled: Boolean(Number(r.enabled)),
    nonOverlapping: Boolean(Number(r.non_overlapping)),
    status: String(r.status) as ScheduledWorkflow["status"],
    lastRunId: r.last_run_id ? String(r.last_run_id) : undefined,
    lastRunAt: r.last_run_at ? String(r.last_run_at) : undefined,
    nextRunAt: r.next_run_at ? String(r.next_run_at) : undefined,
    lastStatus: r.last_status ? String(r.last_status) : undefined,
    lastError: r.last_error ? String(r.last_error) : undefined,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export async function saveSchedule(s: ScheduledWorkflow): Promise<void> {
  await (await db()).execute({
    sql: `INSERT INTO schedules (
            id, name, description, cron_expr, interval_ms, instruction, room_id, bot_id,
            enabled, non_overlapping, status, last_run_id, last_run_at, next_run_at,
            last_status, last_error, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            description = excluded.description,
            cron_expr = excluded.cron_expr,
            interval_ms = excluded.interval_ms,
            instruction = excluded.instruction,
            room_id = excluded.room_id,
            bot_id = excluded.bot_id,
            enabled = excluded.enabled,
            non_overlapping = excluded.non_overlapping,
            status = excluded.status,
            last_run_id = excluded.last_run_id,
            last_run_at = excluded.last_run_at,
            next_run_at = excluded.next_run_at,
            last_status = excluded.last_status,
            last_error = excluded.last_error,
            updated_at = excluded.updated_at`,
    args: [
      s.id,
      s.name,
      s.description,
      s.cronExpr ?? null,
      s.intervalMs ?? null,
      s.instruction,
      s.roomId ?? null,
      s.botId ?? null,
      s.enabled ? 1 : 0,
      s.nonOverlapping ? 1 : 0,
      s.status,
      s.lastRunId ?? null,
      s.lastRunAt ?? null,
      s.nextRunAt ?? null,
      s.lastStatus ?? null,
      s.lastError ?? null,
      s.createdAt,
      s.updatedAt,
    ],
  });
}

export async function getSchedule(id: string): Promise<ScheduledWorkflow | null> {
  const rows = await (await db()).execute({ sql: "SELECT * FROM schedules WHERE id = ?", args: [id] });
  return rows.rows[0] ? rowToSchedule(rows.rows[0] as unknown as Record<string, unknown>) : null;
}

export async function listSchedules(): Promise<ScheduledWorkflow[]> {
  const rows = await (await db()).execute("SELECT * FROM schedules ORDER BY created_at ASC");
  return rows.rows.map((r) => rowToSchedule(r as unknown as Record<string, unknown>));
}

export async function deleteScheduleRow(id: string): Promise<void> {
  await (await db()).execute({ sql: "DELETE FROM schedules WHERE id = ?", args: [id] });
}

// ── model usage logs ────────────────────────────────────────────────────

export async function saveModelUsage(entry: ModelUsageEntry): Promise<void> {
  await (await db()).execute({
    sql: `INSERT INTO model_usage_logs (
            id, run_id, task_id, conversation_id, bot_id, provider, model_id,
            requested_model, fallback_used, input_tokens, output_tokens, cost_usd,
            latency_ms, status, error, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      entry.id,
      entry.runId ?? null,
      entry.taskId ?? null,
      entry.conversationId ?? null,
      entry.botId,
      entry.provider,
      entry.modelId,
      entry.requestedModel,
      entry.fallbackUsed ? 1 : 0,
      entry.inputTokens,
      entry.outputTokens,
      entry.costUsd ?? null,
      entry.latencyMs,
      entry.status,
      entry.error ?? null,
      entry.createdAt,
    ],
  });
}

export async function listModelUsage(limit = 200): Promise<ModelUsageEntry[]> {
  const rows = await (await db()).execute({ sql: "SELECT * FROM model_usage_logs ORDER BY created_at DESC LIMIT ?", args: [limit] });
  return rows.rows.map((r) => ({
    id: String(r.id),
    runId: r.run_id ? String(r.run_id) : undefined,
    taskId: r.task_id ? String(r.task_id) : undefined,
    conversationId: r.conversation_id ? String(r.conversation_id) : undefined,
    botId: String(r.bot_id),
    provider: String(r.provider),
    modelId: String(r.model_id),
    requestedModel: String(r.requested_model),
    fallbackUsed: Boolean(Number(r.fallback_used)),
    inputTokens: Number(r.input_tokens),
    outputTokens: Number(r.output_tokens),
    costUsd: r.cost_usd !== null && r.cost_usd !== undefined ? Number(r.cost_usd) : null,
    latencyMs: Number(r.latency_ms),
    status: String(r.status) as "ok" | "error",
    error: r.error ? String(r.error) : undefined,
    createdAt: String(r.created_at),
  }));
}
