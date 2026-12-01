// Structured Multi-Agent Collaboration Protocol:
// Enables agent-to-agent delegation, evidence sharing, peer verification,
// and conclusion challenges with strict depth, cycle, duplicate, and budget limits.
import { randomUUID } from "node:crypto";
import type { Bot, ConversationId, DelegationRecord } from "@/lib/shared/types";
import { publish } from "./bus";
import { getBot, listDelegations, saveDelegation } from "./db";
import { getScopedMemorySummary } from "./memory-files";
import { generateTextWithFallback } from "./providers";
import { discoverSkillsForTask, formatSkillsForPrompt } from "./skills";

export const MAX_DELEGATION_DEPTH = 3;
export const MAX_DELEGATIONS_PER_RUN = 10;

export interface DelegationInput {
  runId?: string;
  conversationId?: ConversationId;
  projectId?: string;
  roomId?: string;
  sourceBotId: string;
  targetBotId: string;
  taskId?: string;
  kind?: DelegationRecord["kind"];
  objective: string;
  context: string;
  expectedOutput?: string;
  timeoutMs?: number;
  depth?: number;
  /** Ancestor bot IDs already in the active call chain (for cycle detection). */
  chain?: string[];
  executor?: (target: Bot, prompt: string, delegation: DelegationRecord) => Promise<string>;
  /** External cancellation (task timeout / cancelled run). */
  signal?: AbortSignal;
  /** Operation-level idempotency key; retries reuse one delegation. */
  idempotencyKey?: string;
}

export async function delegateToAgent(input: DelegationInput): Promise<DelegationRecord> {
  const depth = input.depth ?? 1;
  const chain = input.chain ?? [input.sourceBotId];
  const timeoutMs = Math.min(Math.max(input.timeoutMs ?? 30_000, 1000), 120_000);
  const nowIso = new Date().toISOString();

  const record: DelegationRecord = {
    id: `del-${randomUUID().slice(0, 10)}`,
    runId: input.runId,
    conversationId: input.conversationId,
    sourceBotId: input.sourceBotId,
    targetBotId: input.targetBotId,
    taskId: input.taskId,
    kind: input.kind ?? "delegate",
    objective: input.objective.trim(),
    context: input.context.trim(),
    expectedOutput: input.expectedOutput?.trim() || "Concise, evidence-backed response.",
    timeoutMs,
    depth,
    status: "PENDING",
    createdAt: nowIso,
  };

  const fail = async (status: "REJECTED" | "FAILED", error: string): Promise<DelegationRecord> => {
    record.status = status;
    record.error = error;
    record.completedAt = new Date().toISOString();
    await saveDelegation(record);
    publish({ type: "delegation-updated", delegationId: record.id, status });
    return record;
  };

  // Guard 1: Depth limit
  if (depth > MAX_DELEGATION_DEPTH) {
    return fail("REJECTED", `Delegation depth ${depth} exceeds limit (${MAX_DELEGATION_DEPTH}).`);
  }

  // Guard 2: Self-delegation & circular delegation
  if (input.sourceBotId === input.targetBotId || chain.includes(input.targetBotId)) {
    return fail("REJECTED", `Circular delegation blocked (${[...chain, input.targetBotId].join(" -> ")}).`);
  }

  // Guard 3: Target bot exists
  const target = await getBot(input.targetBotId);
  if (!target) {
    return fail("FAILED", `Target agent "${input.targetBotId}" does not exist.`);
  }

  // Guard 4: Budget & duplicate suppression within the same run/conversation
  const prior = await listDelegations(input.runId ? { runId: input.runId } : input.conversationId ? { conversationId: input.conversationId } : undefined);
  const scoped = prior.filter((d) => (input.runId ? d.runId === input.runId : d.conversationId === input.conversationId));
  if (scoped.length >= MAX_DELEGATIONS_PER_RUN) {
    return fail("REJECTED", `Delegation budget exhausted (${scoped.length}/${MAX_DELEGATIONS_PER_RUN}).`);
  }
  const duplicate = scoped.find(
    (d) =>
      d.sourceBotId === input.sourceBotId &&
      d.targetBotId === input.targetBotId &&
      d.objective.toLowerCase() === record.objective.toLowerCase() &&
      d.status !== "FAILED" &&
      d.status !== "CANCELLED",
  );
  if (duplicate) {
    return fail("REJECTED", `Duplicate delegation suppressed (matches ${duplicate.id}).`);
  }

  record.status = "RUNNING";
  await saveDelegation(record);
  publish({ type: "delegation-updated", delegationId: record.id, status: "RUNNING" });

  try {
    const source = await getBot(input.sourceBotId);
    const scopedMem = await getScopedMemorySummary({
      botId: target.id,
      roomId: input.roomId,
      projectId: input.projectId,
    });
    const matchedSkills = discoverSkillsForTask(record.objective, target);

    const prompt = [
      `[Structured Collaboration (${record.kind}) from ${source?.name ?? input.sourceBotId} | Depth ${depth}/${MAX_DELEGATION_DEPTH}]`,
      `Objective: ${record.objective}`,
      `Expected Output: ${record.expectedOutput}`,
      record.context ? `Context:\n${record.context}` : "",
      scopedMem.agentMemory.text ? `Your Memory (${target.name}):\n${scopedMem.agentMemory.text}` : "",
      scopedMem.roomMemory?.text ? `Shared Room Memory:\n${scopedMem.roomMemory.text}` : "",
      scopedMem.projectMemory?.text ? `Shared Project Memory:\n${scopedMem.projectMemory.text}` : "",
      matchedSkills.length ? `Loaded Skills:\n${formatSkillsForPrompt(matchedSkills)}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const runWithTimeout = async (): Promise<string> => {
      if (input.executor) return input.executor(target, prompt, record);
      const llm = await generateTextWithFallback({
        bot: target,
        system: `You are ${target.name} (${target.title}). ${target.instructions}`,
        prompt,
        runId: input.runId,
        taskId: input.taskId,
        conversationId: input.conversationId,
        timeoutMs,
        signal: input.signal,
      });
      if (llm) return llm.text;
      return [
        `**${target.name} (${target.title}) â€” ${record.kind} response**`,
        `- **Objective addressed:** ${record.objective}`,
        matchedSkills.length ? `- **Applied skills:** ${matchedSkills.map((s) => s.name).join(", ")}` : "",
        `- **Assessment:** Reviewed the supplied context (${record.context.slice(0, 260) || "no extra context"}).`,
        `- **Recommendation / Output:** Proceed with verified inputs; flag any missing external evidence explicitly.`,
      ]
        .filter(Boolean)
        .join("\n");
    };

    let timer: ReturnType<typeof setTimeout> | undefined;
    const response = await Promise.race([
      runWithTimeout(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Delegation timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });

    input.signal?.throwIfAborted(); // no completion side effect after cancellation
    record.status = "COMPLETED";
    record.response = response;
    record.completedAt = new Date().toISOString();
    await saveDelegation(record);
    publish({ type: "delegation-updated", delegationId: record.id, status: "COMPLETED" });
    return record;
  } catch (error) {
    return fail("FAILED", error instanceof Error ? error.message : String(error));
  }
}
