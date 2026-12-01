// Centralized Tool Authorization Gateway.
//
// EVERY agent-triggered operation (native Mastra tool, MCP, Composio, GitHub,
// browser, code execution, external write) passes through `authorizeAndExecute`
// before any side effect. It enforces, in one place:
//   - agent identity + permissions          (bot.id, bot.approval, controlledRules)
//   - execution run ID                      (runId)
//   - tool identity                         (toolName)
//   - integration identity                  (integration)
//   - action category                       (category)
//   - target resource                       (resource)
//   - target host                           (targetHost, resolved destination)
//   - canonical action arguments            (argumentsObj -> fingerprintFor, secrets stripped)
//   - approval state                        (approvalId -> claimApprovedExecution, TOCTOU, fingerprint, expiry, single-use)
//   - action budget                         (controlled maxActionsPerRun, concurrency-safe SQLite claim)
//   - cancellation state                    (AbortSignal + run cancellation)
//   - idempotency identity                  (operationKey -> effectively-once)
//
// FAIL CLOSED: missing/unknown approval, hard-denied action, cancelled run, or
// budget escalation without approval => side effect NOT executed.
import type { ApprovalRequest } from "@/lib/shared/types";
import type { Bot } from "@/lib/shared/types";
import { enforceToolPolicy } from "./approvals";
import { InputError } from "./errors";
import { fingerprintFor } from "./action-binding";

export interface ToolCallContext {
  bot: Bot;
  toolName: string;
  category: string;
  integration?: string;
  targetHost?: string;
  resource?: string;
  runId?: string;
  conversationId?: ApprovalRequest["conversationId"];
  taskId?: string;
  sourceType?: ApprovalRequest["sourceType"];
  approvalId?: string;
  argumentsObj?: unknown;
  actionPreview?: string;
  isExternalWrite?: boolean;
  signal?: AbortSignal;
  /** Stable idempotency identity; defaults to a fingerprint of the action. */
  operationKey?: string;
  skipBudget?: boolean;
  /** Cancellation probe for run-level cancellation (e.g. workflow CANCELLED). */
  isRunCancelled?: () => Promise<boolean> | boolean;
}

export interface AuthorizationOutcome<T> {
  result: T;
  operationKey: string;
  fingerprint: string;
}

/** Compute the stable idempotency key + canonical action fingerprint for a call. */
export function operationIdentity(ctx: ToolCallContext): { operationKey: string; fingerprint: string } {
  const { fingerprint } = fingerprintFor({
    sourceType: ctx.sourceType ?? "tool_call",
    integration: ctx.integration ?? "native",
    toolName: ctx.toolName,
    category: ctx.category,
    resource: ctx.resource,
    argumentsObj: ctx.argumentsObj ?? {},
  });
  const operationKey =
    ctx.operationKey ??
    `op:${ctx.runId ?? "no-run"}:${ctx.bot.id}:${fingerprint.slice(0, 32)}`;
  return { operationKey, fingerprint };
}

export async function authorizeAndExecute<T>(ctx: ToolCallContext, sideEffect: (info: { operationKey: string; fingerprint: string; providerIdempotencyKey: string }) => Promise<T>): Promise<AuthorizationOutcome<T>> {
  // Cancellation before anything else.
  if (ctx.signal?.aborted) throw new InputError(`Tool "${ctx.toolName}" cancelled before execution.`);
  if (ctx.isRunCancelled && (await ctx.isRunCancelled())) throw new InputError(`Tool "${ctx.toolName}" cancelled: run is cancelled.`);

  const { operationKey, fingerprint } = operationIdentity(ctx);

  const { result } = await enforceToolPolicy(
    {
      bot: ctx.bot,
      toolName: ctx.toolName,
      category: ctx.category,
      targetHost: ctx.targetHost,
      isExternalWrite: ctx.isExternalWrite,
      approvalId: ctx.approvalId,
      sourceType: ctx.sourceType ?? "tool_call",
      argumentsObj: ctx.argumentsObj ?? {},
      actionPreview: ctx.actionPreview ?? `${ctx.toolName}${ctx.resource ? ` on ${ctx.resource}` : ""}`,
      integration: ctx.integration,
      resource: ctx.resource,
      conversationId: ctx.conversationId,
      runId: ctx.runId,
      taskId: ctx.taskId,
      signal: ctx.signal,
      operationKey,
      skipBudget: ctx.skipBudget,
    },
    async () => {
      // Re-check cancellation immediately before the side effect.
      if (ctx.signal?.aborted) throw new InputError(`Tool "${ctx.toolName}" cancelled before execution.`);
      if (ctx.isRunCancelled && (await ctx.isRunCancelled())) throw new InputError(`Tool "${ctx.toolName}" cancelled before execution.`);
      return sideEffect({ operationKey, fingerprint, providerIdempotencyKey: `opk-${operationKey}`.slice(0, 255) });
    },
  );

  return { result, operationKey, fingerprint };
}

/**
 * Wrap a native Mastra tool's execute with the centralized gateway.
 * `category` is resolved per call; `isExternalWrite` marks sensitive ops.
 */
export function wrapNativeTool<T>(
  tool: T,
  meta: {
    toolName: string;
    category: string | ((input: unknown) => string);
    integration?: string;
    isExternalWrite?: boolean | ((input: unknown) => boolean);
    targetHost?: (input: unknown) => string | undefined;
    resource?: (input: unknown) => string | undefined;
    getBot: () => Bot;
    skipBudget?: boolean;
  },
): T {
  const t = tool as { execute?: (input: unknown, ctx?: unknown) => Promise<unknown> };
  const orig = t.execute?.bind(tool);
  if (typeof orig !== "function") return tool;
  const wrapped = async (input: unknown, ctx?: unknown) => {
    const bot = meta.getBot();
    const category = typeof meta.category === "function" ? meta.category(input) : meta.category;
    const isExternalWrite = typeof meta.isExternalWrite === "function" ? meta.isExternalWrite(input) : Boolean(meta.isExternalWrite);
    const approvalId = (input as { approvalId?: string } | undefined)?.approvalId;
    const runId = extractRunId(ctx);
    const signal = extractSignal(ctx);
    const { result } = await authorizeAndExecute(
      {
        bot,
        toolName: meta.toolName,
        category,
        integration: meta.integration ?? "native",
        targetHost: meta.targetHost?.(input),
        resource: meta.resource?.(input),
        runId,
        conversationId: extractConversationId(ctx),
        sourceType: "tool_call",
        approvalId,
        argumentsObj: input ?? {},
        isExternalWrite,
        signal,
        skipBudget: meta.skipBudget,
      },
      () => orig(input, ctx),
    );
    return result;
  };
  return { ...(tool as object), execute: wrapped } as T;
}

function extractRunId(ctx: unknown): string | undefined {
  const c = ctx as { runId?: string; context?: { runId?: string } } | undefined;
  return c?.runId ?? c?.context?.runId;
}
function extractConversationId(ctx: unknown): string | undefined {
  const c = ctx as { conversationId?: string; context?: { conversationId?: string } } | undefined;
  return c?.conversationId ?? c?.context?.conversationId;
}
function extractSignal(ctx: unknown): AbortSignal | undefined {
  const c = ctx as { signal?: AbortSignal; abortSignal?: AbortSignal } | undefined;
  return c?.signal ?? c?.abortSignal;
}
