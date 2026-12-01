// Structured observability + correlation IDs. NO secrets, NO private memory in logs.
import { randomUUID } from "node:crypto";

export interface StructuredLog {
  ts: string;
  level: "debug" | "info" | "warn" | "error";
  msg: string;
  correlationId?: string;
  runId?: string;
  taskId?: string;
  botId?: string;
  delegationId?: string;
  toolName?: string;
  integration?: string;
  operationKey?: string;
  approvalId?: string;
  provider?: string;
  model?: string;
  status?: string;
  retryCount?: number;
  latencyMs?: number;
  tokenUsage?: { input?: number; output?: number };
  [k: string]: unknown;
}

const SECRET_KEY = /(^|_)(api[_-]?key|apikey|key|secret|token|password|passwd|authorization|auth|bearer|credential|credentials|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key|session[_-]?key)$/i;

export function redactSecrets(value: unknown, depth = 0): unknown {
  if (value == null) return value;
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redactSecrets(v, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY.test(k)) { out[k] = "[REDACTED]"; continue; }
      out[k] = redactSecrets(v, depth + 1);
    }
    return out;
  }
  return value;
}

export function newCorrelationId(): string { return `corr-${randomUUID().slice(0, 12)}`; }

export function log(event: StructuredLog): void {
  const safe = redactSecrets(event) as StructuredLog;
  safe.ts = safe.ts ?? new Date().toISOString();
  console.log(JSON.stringify(safe));
}

/** Operational view data (no secrets). */
export async function operationalStatus(): Promise<Record<string, unknown>> {
  const { db } = await import("./db");
  const client = await db();
  const q = async (sql: string) => { try { return Number(((await client.execute(sql)).rows[0] as Record<string, unknown>)?.n ?? 0); } catch { return -1; } };
  const [runsRunning, runsWaiting, tasksRunning, tasksFailed, approvalsPending, opsUnknown, opsStuck, schedulesFailing] = await Promise.all([
    q("SELECT COUNT(*) n FROM workflow_runs WHERE status='RUNNING'"),
    q("SELECT COUNT(*) n FROM workflow_runs WHERE status='WAITING_FOR_APPROVAL'"),
    q("SELECT COUNT(*) n FROM workflow_tasks WHERE status='RUNNING'"),
    q("SELECT COUNT(*) n FROM workflow_tasks WHERE status='FAILED'"),
    q("SELECT COUNT(*) n FROM approvals WHERE status='pending'"),
    q("SELECT COUNT(*) n FROM operation_idempotency WHERE operation_status IN ('OUTCOME_UNKNOWN','RECONCILIATION_REQUIRED')"),
    q("SELECT COUNT(*) n FROM operation_idempotency WHERE operation_status IN ('CLAIMED','EXECUTING') AND lease_expires_at IS NOT NULL AND lease_expires_at <= datetime('now')"),
    q("SELECT COUNT(*) n FROM schedules WHERE last_status='FAILED'"),
  ]);
  return { runsRunning, runsWaiting, tasksRunning, tasksFailed, approvalsPending, opsUnknown, opsStuck, schedulesFailing, generatedAt: new Date().toISOString() };
}
