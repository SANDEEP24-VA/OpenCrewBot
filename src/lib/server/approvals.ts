// Backend-enforced Approval Queue & Audit Trail with TOCTOU protection.
// Rejected, expired, or unapproved operations NEVER execute their side effect.
import { randomUUID } from "node:crypto";
import type { ApprovalAuditEntry, ApprovalRequest, ApprovalStatus, ConversationId, RiskLevel } from "@/lib/shared/types";
import { publish } from "./bus";
import { addApprovalAudit, db, getApproval, getWorkflowTask, listApprovals, saveApproval, saveWorkflowTask, recordWorkflowEvent } from "./db";
import { InputError } from "./errors";

const DEFAULT_EXPIRY_MS = 30 * 60 * 1000; // 30 minutes

export class ApprovalRequiredError extends Error {
  readonly approval: ApprovalRequest;
  constructor(approval: ApprovalRequest) {
    super(`Approval required (${approval.id}): ${approval.actionPreview}`);
    this.name = "ApprovalRequiredError";
    this.approval = approval;
  }
}

export class ApprovalDeniedError extends Error {
  readonly approvalId: string;
  readonly status: ApprovalStatus;
  constructor(approvalId: string, status: ApprovalStatus, reason?: string) {
    super(`Action blocked because approval ${approvalId} is ${status}${reason ? `: ${reason}` : ""}.`);
    this.name = "ApprovalDeniedError";
    this.approvalId = approvalId;
    this.status = status;
  }
}

export async function createApprovalRequest(input: {
  sourceType: ApprovalRequest["sourceType"];
  conversationId?: ConversationId;
  runId?: string;
  taskId?: string;
  botId: string;
  toolCallId?: string;
  toolName: string;
  category: string;
  actionPreview: string;
  argumentsObj?: unknown;
  riskLevel?: RiskLevel;
  ttlMs?: number;
}): Promise<ApprovalRequest> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + (input.ttlMs ?? DEFAULT_EXPIRY_MS)).toISOString();
  const approval: ApprovalRequest = {
    id: `apr-${randomUUID().slice(0, 10)}`,
    sourceType: input.sourceType,
    conversationId: input.conversationId,
    runId: input.runId,
    taskId: input.taskId,
    botId: input.botId,
    toolCallId: input.toolCallId,
    toolName: input.toolName,
    category: input.category,
    actionPreview: input.actionPreview.slice(0, 500),
    argumentsJson: JSON.stringify(input.argumentsObj ?? {}),
    riskLevel: input.riskLevel ?? "medium",
    status: "pending",
    expiresAt,
    createdAt: now.toISOString(),
  };
  await saveApproval(approval);
  await addApprovalAudit({
    id: randomUUID(),
    approvalId: approval.id,
    eventType: "created",
    actor: `bot:${input.botId}`,
    details: { toolName: input.toolName, category: input.category, riskLevel: approval.riskLevel, preview: approval.actionPreview },
    createdAt: now.toISOString(),
  });
  publish({ type: "approval-updated", approvalId: approval.id, status: "pending" });
  return approval;
}

export async function expireStaleApprovals(): Promise<number> {
  const nowIso = new Date().toISOString();
  const pending = await listApprovals("pending");
  let count = 0;
  for (const apr of pending) {
    if (apr.expiresAt <= nowIso) {
      await decideApproval(apr.id, "expired", "system:expiry-sweeper", "Approval window expired.");
      count++;
    }
  }
  return count;
}

export async function decideApproval(
  approvalId: string,
  decision: "approved" | "rejected" | "cancelled" | "expired",
  actor = "owner",
  reason?: string,
): Promise<ApprovalRequest> {
  const current = await getApproval(approvalId);
  if (!current) throw new InputError(`Approval "${approvalId}" not found.`);
  if (current.status !== "pending") {
    throw new InputError(`Approval "${approvalId}" is already ${current.status}.`);
  }

  const nowIso = new Date().toISOString();
  const finalStatus: ApprovalStatus = decision === "approved" && current.expiresAt <= nowIso ? "expired" : decision;

  const client = await db();
  const res = await client.execute({
    sql: `UPDATE approvals SET status = ?, actor = ?, reason = ?, decided_at = ?
          WHERE id = ? AND status = 'pending'`,
    args: [finalStatus, actor, reason ?? null, nowIso, approvalId],
  });
  if (res.rowsAffected !== 1) {
    throw new InputError(`Approval "${approvalId}" changed concurrently.`);
  }

  const updated = (await getApproval(approvalId))!;
  await addApprovalAudit({
    id: randomUUID(),
    approvalId,
    eventType: `decision:${finalStatus}`,
    actor,
    details: { reason: reason ?? null, previousStatus: current.status },
    createdAt: nowIso,
  });

  publish({ type: "approval-updated", approvalId, status: finalStatus });

  // Propagate decision to any workflow task parked on this approval
  if (updated.taskId && updated.runId) {
    const task = await getWorkflowTask(updated.taskId);
    if (task && task.status === "WAITING_FOR_APPROVAL") {
      if (finalStatus === "approved") {
        task.approvalStatus = "approved";
        task.status = "READY";
        task.updatedAt = nowIso;
        await saveWorkflowTask(task);
        await recordWorkflowEvent({
          id: randomUUID(),
          runId: task.runId,
          taskId: task.id,
          eventType: "task.approval_granted",
          actor,
          payload: { approvalId, reason: reason ?? null },
          createdAt: nowIso,
        });
        publish({ type: "task-updated", runId: task.runId, taskId: task.id, status: "READY" });
      } else {
        task.approvalStatus = finalStatus === "expired" ? "expired" : "rejected";
        task.status = "CANCELLED";
        task.error = `Human approval ${finalStatus}${reason ? `: ${reason}` : "."}`;
        task.completedAt = nowIso;
        task.updatedAt = nowIso;
        await saveWorkflowTask(task);
        await recordWorkflowEvent({
          id: randomUUID(),
          runId: task.runId,
          taskId: task.id,
          eventType: `task.approval_${finalStatus}`,
          actor,
          payload: { approvalId, reason: reason ?? null },
          createdAt: nowIso,
        });
        publish({ type: "task-updated", runId: task.runId, taskId: task.id, status: "CANCELLED" });
      }
    }
  }

  return updated;
}

/**
 * Atomically claims an approved request right before the side effect executes
 * so a rejected, expired, cancelled, or already-consumed approval can NEVER run
 * (TOCTOU + idempotency protection).
 */
export async function claimApprovedExecution(approvalId: string, actor = "system:executor"): Promise<ApprovalRequest> {
  const existing = await getApproval(approvalId);
  if (!existing) throw new ApprovalDeniedError(approvalId, "cancelled", "Approval record does not exist");

  const nowIso = new Date().toISOString();
  if (existing.status === "pending" && existing.expiresAt <= nowIso) {
    await decideApproval(approvalId, "expired", "system:expiry-guard", "Expired before execution");
  }

  const fresh = await getApproval(approvalId);
  if (!fresh || fresh.status !== "approved") {
    await addApprovalAudit({
      id: randomUUID(),
      approvalId,
      eventType: "execution_blocked",
      actor,
      details: { status: fresh?.status ?? "missing", reason: "Not approved" },
      createdAt: nowIso,
    });
    throw new ApprovalDeniedError(approvalId, fresh?.status ?? "cancelled", fresh?.reason);
  }

  if (fresh.expiresAt <= nowIso) {
    await addApprovalAudit({
      id: randomUUID(),
      approvalId,
      eventType: "execution_blocked",
      actor,
      details: { status: "expired" },
      createdAt: nowIso,
    });
    throw new ApprovalDeniedError(approvalId, "expired", "Approval expired before execution");
  }

  const client = await db();
  const claim = await client.execute({
    sql: `UPDATE approvals SET executed_at = ?
          WHERE id = ? AND status = 'approved' AND executed_at IS NULL AND expires_at > ?`,
    args: [nowIso, approvalId, nowIso],
  });

  if (claim.rowsAffected !== 1) {
    await addApprovalAudit({
      id: randomUUID(),
      approvalId,
      eventType: "execution_blocked_duplicate_or_race",
      actor,
      details: { alreadyExecutedAt: fresh.executedAt ?? null },
      createdAt: nowIso,
    });
    throw new ApprovalDeniedError(approvalId, "cancelled", "Approval already consumed or concurrently changed");
  }

  await addApprovalAudit({
    id: randomUUID(),
    approvalId,
    eventType: "executed",
    actor,
    details: { toolName: fresh.toolName },
    createdAt: nowIso,
  });

  return (await getApproval(approvalId))!;
}

/**
 * Backend enforcement gate wrapping every sensitive side effect.
 * If `requiresApproval` is true and no consumed-free approved `approvalId` is
 * supplied, creates a pending approval and throws ApprovalRequiredError without
 * invoking `sideEffect`.
 */
export async function executeWithApprovalGate<T>(
  params: {
    requiresApproval: boolean;
    approvalId?: string;
    sourceType: ApprovalRequest["sourceType"];
    conversationId?: ConversationId;
    runId?: string;
    taskId?: string;
    botId: string;
    toolCallId?: string;
    toolName: string;
    category: string;
    actionPreview: string;
    argumentsObj?: unknown;
    riskLevel?: RiskLevel;
  },
  sideEffect: () => Promise<T>,
): Promise<T> {
  if (params.requiresApproval) {
    if (!params.approvalId) {
      const apr = await createApprovalRequest(params);
      throw new ApprovalRequiredError(apr);
    }
    await claimApprovedExecution(params.approvalId, `bot:${params.botId}`);
  }
  return sideEffect();
}

export async function getApprovalAuditTrail(approvalId?: string): Promise<ApprovalAuditEntry[]> {
  const { listApprovalAudit } = await import("./db");
  return listApprovalAudit(approvalId);
}
