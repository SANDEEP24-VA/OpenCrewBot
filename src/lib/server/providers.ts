// Multi-Model Provider Adapters, Task-Based Routing, Fallback Chains, and
// Honest Token/Cost Telemetry.
import { randomUUID } from "node:crypto";
import type { MastraModelConfig } from "@mastra/core/llm";
import type { Bot, ModelOption, ModelProviderKind, TaskComplexity } from "@/lib/shared/types";
import { OLLAMA_BASE_URL, OPENAI_COMPAT_BASE_URL, isMock, keys } from "./config";
import { saveModelUsage } from "./db";
import { createMockModel } from "./mock-model";
import { costUsd, findModel, inferProviderKind, listModels } from "./models";

export interface RoutedModelDecision {
  requestedModel: string;
  selectedModel: string;
  providerKind: ModelProviderKind;
  reason: string;
  fallbackChain: string[];
}

export function resolveMastraModelConfig(modelId: string, botName: string): MastraModelConfig {
  const kind = inferProviderKind(modelId);
  if (kind === "mock" || (kind === "nebius" && isMock() && !modelId.startsWith("ollama/") && !modelId.startsWith("openai-compat/"))) {
    return createMockModel(botName) as unknown as MastraModelConfig;
  }
  if (kind === "ollama") {
    const ollamaModel = modelId.replace(/^ollama\//, "");
    return {
      providerId: "ollama",
      modelId: ollamaModel,
      url: `${OLLAMA_BASE_URL()}/v1`,
      apiKey: "ollama",
      api: "chat",
    };
  }
  if (kind === "openai-compatible") {
    const targetId = modelId.replace(/^openai-compat\//, "");
    return {
      providerId: "openai-compatible",
      modelId: targetId,
      url: OPENAI_COMPAT_BASE_URL(),
      apiKey: process.env.OPENAI_API_KEY || "",
      api: "chat",
    };
  }
  return `nebius/${modelId}` as unknown as MastraModelConfig;
}

/**
 * Task-based dynamic model routing: selects fast/low-cost models for simple tasks,
 * tool-capable balanced models for medium tasks, and strong reasoning models for
 * complex tasks, honoring local Ollama or live Nebius availability.
 */
export async function routeModelForTask(params: {
  bot: Bot;
  complexity: TaskComplexity;
  requiresTools: boolean;
}): Promise<RoutedModelDecision> {
  const { bot, complexity, requiresTools } = params;
  const catalog = await listModels();

  const ollamaOptIn = process.env.OPENCREWBOT_USE_OLLAMA === "true";
  const isRunnable = (m: ModelOption): boolean => {
    if (m.providerKind === "mock") return true;
    if (m.providerKind === "ollama") return m.live && (ollamaOptIn || bot.model.startsWith("ollama/") || Boolean(bot.fallbackModels?.some((f) => f.startsWith("ollama/"))));
    if (m.providerKind === "openai-compatible") return keys.openaiCompatible();
    return keys.nebius();
  };

  const runnable = catalog.filter((m) => isRunnable(m) && (!requiresTools || m.tools));
  const requested = bot.model;

  if (!bot.autoRouteModel) {
    const direct = catalog.find((m) => m.id === requested);
    const kind = direct?.providerKind ?? inferProviderKind(requested);
    const canRunDirect = direct ? isRunnable(direct) : kind === "nebius" ? keys.nebius() : false;
    const selected = canRunDirect
      ? requested
      : (runnable.find((m) => m.providerKind !== "mock" && (ollamaOptIn || m.providerKind !== "ollama"))?.id ?? "mock/mock-model");
    const fallbacks = [...(bot.fallbackModels ?? []), ...runnable.filter((m) => m.id !== selected).slice(0, 2).map((m) => m.id), "mock/mock-model"];
    return {
      requestedModel: requested,
      selectedModel: selected,
      providerKind: inferProviderKind(selected),
      reason: canRunDirect ? "Assigned bot model" : "Primary provider key unset; routed to runnable adapter",
      fallbackChain: [...new Set(fallbacks)],
    };
  }

  // Auto-routing enabled: match complexity tier across active providers
  const nonMock = runnable.filter((m) => m.providerKind !== "mock" && (ollamaOptIn || m.providerKind !== "ollama"));
  let picked: ModelOption | undefined;
  let reason = "";

  if (complexity === "low") {
    picked = nonMock.find((m) => m.local) ?? nonMock.slice().sort((a, b) => (a.inputPerM ?? 99) - (b.inputPerM ?? 99))[0];
    reason = "Task-routed (low complexity -> fastest/lowest-cost tool-capable model)";
  } else if (complexity === "high") {
    picked =
      nonMock.find((m) => /397B|Pro|550b|Kimi-K3|qwen3/i.test(m.id)) ??
      nonMock.find((m) => m.reasoning) ??
      nonMock[0];
    reason = "Task-routed (high complexity -> strongest reasoning/tool model)";
  } else {
    picked = nonMock.find((m) => /MiniMax|Flash|qwen3|llama3\.2/i.test(m.id)) ?? nonMock[0];
    reason = "Task-routed (medium complexity -> balanced model)";
  }

  const selected = picked?.id ?? "mock/mock-model";
  const fallbacks = [
    ...(bot.fallbackModels ?? []),
    ...nonMock.filter((m) => m.id !== selected).slice(0, 2).map((m) => m.id),
    "mock/mock-model",
  ];
  return {
    requestedModel: requested,
    selectedModel: selected,
    providerKind: inferProviderKind(selected),
    reason: picked ? reason : "No live provider active; routed to mock model",
    fallbackChain: [...new Set(fallbacks)],
  };
}

/** Direct OpenAI-compatible chat completion helper for Ollama/Nebius/Custom providers. */
async function callOpenAICompatibleChat(params: {
  url: string;
  apiKey: string;
  model: string;
  system: string;
  prompt: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
  params.signal?.throwIfAborted();
  const res = await fetch(`${params.url.replace(/\/+$/, "")}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(params.apiKey ? { Authorization: `Bearer ${params.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: params.model,
      messages: [
        { role: "system", content: params.system },
        { role: "user", content: params.prompt },
      ],
      temperature: 0.2,
    }),
    signal: params.signal ? AbortSignal.any([params.signal, AbortSignal.timeout(params.timeoutMs ?? 45_000)]) : AbortSignal.timeout(params.timeoutMs ?? 45_000),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Provider HTTP ${res.status}: ${errText.slice(0, 240)}`);
  }
  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const text = json.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error("Provider returned an empty completion.");
  return {
    text,
    inputTokens: json.usage?.prompt_tokens ?? 0,
    outputTokens: json.usage?.completion_tokens ?? 0,
  };
}

export async function generateTextWithFallback(params: {
  bot: Bot;
  system: string;
  prompt: string;
  complexity?: TaskComplexity;
  runId?: string;
  taskId?: string;
  conversationId?: string;
  timeoutMs?: number;
  allowMockFallback?: boolean;
  /** External cancellation (task timeout / cancelled run). */
  signal?: AbortSignal;
}): Promise<{
  text: string;
  provider: ModelProviderKind;
  modelId: string;
  requestedModel: string;
  fallbackUsed: boolean;
  inputTokens: number;
  outputTokens: number;
  costUsd: number | null;
  latencyMs: number;
} | null> {
  const routing = await routeModelForTask({
    bot: params.bot,
    complexity: params.complexity ?? "medium",
    requiresTools: false,
  });

  const candidates = [routing.selectedModel, ...routing.fallbackChain].filter((m, idx, arr) => arr.indexOf(m) === idx);
  for (let i = 0; i < candidates.length; i++) {
    const modelId = candidates[i];
    const kind = inferProviderKind(modelId);
    if (kind === "mock") {
      if (!params.allowMockFallback) continue;
      return null;
    }

    const start = Date.now();
    try {
      let out: { text: string; inputTokens: number; outputTokens: number };
      if (kind === "ollama") {
        out = await callOpenAICompatibleChat({
          url: `${OLLAMA_BASE_URL()}/v1`,
          apiKey: "ollama",
          model: modelId.replace(/^ollama\//, ""),
          system: params.system,
          prompt: params.prompt,
          timeoutMs: params.timeoutMs,
          signal: params.signal,
        });
      } else if (kind === "openai-compatible") {
        if (!keys.openaiCompatible()) continue;
        out = await callOpenAICompatibleChat({
          url: OPENAI_COMPAT_BASE_URL(),
          apiKey: process.env.OPENAI_API_KEY || "",
          model: modelId.replace(/^openai-compat\//, ""),
          system: params.system,
          prompt: params.prompt,
          timeoutMs: params.timeoutMs,
          signal: params.signal,
        });
      } else {
        if (!keys.nebius()) continue;
        out = await callOpenAICompatibleChat({
          url: "https://api.tokenfactory.nebius.com/v1",
          apiKey: process.env.NEBIUS_API_KEY || "",
          model: modelId,
          system: params.system,
          prompt: params.prompt,
          timeoutMs: params.timeoutMs,
          signal: params.signal,
        });
      }

      const latencyMs = Date.now() - start;
      const modelMeta = await findModel(modelId);
      const cost = costUsd(modelMeta, out.inputTokens, out.outputTokens);
      await saveModelUsage({
        id: randomUUID(),
        runId: params.runId,
        taskId: params.taskId,
        conversationId: params.conversationId,
        botId: params.bot.id,
        provider: kind,
        modelId,
        requestedModel: routing.requestedModel,
        fallbackUsed: i > 0 || modelId !== routing.requestedModel,
        inputTokens: out.inputTokens,
        outputTokens: out.outputTokens,
        costUsd: cost,
        latencyMs,
        status: "ok",
        createdAt: new Date().toISOString(),
      });

      return {
        text: out.text,
        provider: kind,
        modelId,
        requestedModel: routing.requestedModel,
        fallbackUsed: i > 0 || modelId !== routing.requestedModel,
        inputTokens: out.inputTokens,
        outputTokens: out.outputTokens,
        costUsd: cost,
        latencyMs,
      };
    } catch (error) {
      await saveModelUsage({
        id: randomUUID(),
        runId: params.runId,
        taskId: params.taskId,
        conversationId: params.conversationId,
        botId: params.bot.id,
        provider: kind,
        modelId,
        requestedModel: routing.requestedModel,
        fallbackUsed: i > 0,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: null,
        latencyMs: Date.now() - start,
        status: "error",
        error: error instanceof Error ? error.message : String(error),
        createdAt: new Date().toISOString(),
      });
    }
  }

  return null;
}
