// Multi-provider model catalog: Nebius Token Factory (live + static fallback),
// local Ollama auto-discovery, custom OpenAI-compatible endpoints, and mock mode.
import type { ModelOption, ModelProviderKind } from "@/lib/shared/types";
import { OLLAMA_BASE_URL, OPENAI_COMPAT_BASE_URL, keys } from "./config";

export const DEFAULT_MODEL = "MiniMaxAI/MiniMax-M3";

type Row = [id: string, context: number, tools: boolean, reasoning: boolean, vision: boolean, inPerM: number, outPerM: number];

const STATIC: Row[] = [
  ["MiniMaxAI/MiniMax-M3", 1048576, true, true, false, 0.3, 1.2],
  ["deepseek-ai/DeepSeek-V4-Flash-0731", 1024000, true, true, false, 0.14, 0.28],
  ["deepseek-ai/DeepSeek-V4.1-Flash", 1048000, true, true, true, 0.3, 1.2],
  ["deepseek-ai/DeepSeek-V4-Pro", 1048576, true, true, false, 1.75, 3.5],
  ["Qwen/Qwen3.5-397B-A17B", 262144, true, true, false, 0.6, 3.6],
  ["Qwen/Qwen3.8-27B", 262144, true, true, false, 0.45, 3],
  ["Qwen/Qwen3-235B-A22B-Instruct-2507", 262144, true, false, false, 0.2, 0.6],
  ["Qwen/Qwen3-30B-A3B-Instruct-2507", 262144, true, false, false, 0.1, 0.3],
  ["zai-org/GLM-5.3", 1024000, true, true, false, 1.4, 4.4],
  ["zai-org/GLM-5.3-Flash", 1024000, true, true, false, 0.15, 0.5],
  ["moonshotai/Kimi-K3", 1048576, true, true, false, 3, 15],
  ["moonshotai/Kimi-K2.7-Code", 262144, true, true, false, 0.95, 4],
  ["nvidia/Nemotron-3_5-Lightning", 1048576, true, true, false, 0.06, 0.24],
  ["nvidia/nemotron-3-super-120b-a12b", 262144, true, true, false, 0.3, 0.9],
  ["nvidia/Nemotron-3-Ultra-550b-a55b", 1048576, true, true, false, 1, 3],
  ["openai/gpt-oss-120b", 131072, true, true, false, 0.15, 0.6],
  ["NousResearch/Hermes-4-405B", 131072, true, true, false, 1, 3],
  ["google/gemma-3-27b-it", 110000, true, false, true, 0.1, 0.3],
];

function label(id: string): string {
  const name = id.split("/").pop() ?? id;
  return name.replace(/[-_]/g, " ").replace(/\s+/g, " ").trim();
}

function fromRow([id, context, tools, reasoning, vision, inPerM, outPerM]: Row, live = false): ModelOption {
  return {
    id,
    label: label(id),
    provider: id.split("/")[0],
    providerKind: "nebius",
    context,
    tools,
    reasoning,
    vision,
    inputPerM: inPerM,
    outputPerM: outPerM,
    live,
    local: false,
  };
}

const staticOptions = STATIC.map((r) => fromRow(r));

interface LiveModel {
  id: string;
  name?: string;
  context_length?: number;
  architecture?: { modality?: string };
  pricing?: { prompt?: string; completion?: string };
  supported_features?: string[] | null;
  status?: string | null;
}

const g = globalThis as unknown as { __opencrewbotModels?: { at: number; options: ModelOption[] } };
const LIVE_TTL_MS = 10 * 60 * 1000;

async function fetchNebiusLive(): Promise<ModelOption[] | null> {
  const key = process.env.NEBIUS_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch("https://api.tokenfactory.nebius.com/v1/models?verbose=true", {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: LiveModel[] };
    const known = new Map(staticOptions.map((o) => [o.id, o]));
    const options: ModelOption[] = [];
    for (const m of json.data ?? []) {
      const modality = m.architecture?.modality ?? "text->text";
      if (!modality.endsWith("->text")) continue;
      if (m.status && m.status !== "active") continue;
      const base = known.get(m.id);
      const features = m.supported_features ? new Set(m.supported_features.map((f) => f.toLowerCase())) : null;
      const name = m.name ? label(m.name.split("/").pop() ?? m.name) : undefined;
      const perM = (v?: string) => (v === undefined ? null : Math.round(Number(v) * 1e6 * 10_000) / 10_000);
      options.push({
        id: m.id,
        label: name ?? base?.label ?? label(m.id),
        provider: m.id.split("/")[0],
        providerKind: "nebius",
        context: m.context_length ?? base?.context ?? 0,
        tools: features ? features.has("tools") : (base?.tools ?? false),
        reasoning: features ? features.has("reasoning") : (base?.reasoning ?? false),
        vision: base?.vision ?? modality.includes("image"),
        inputPerM: perM(m.pricing?.prompt) ?? base?.inputPerM ?? null,
        outputPerM: perM(m.pricing?.completion) ?? base?.outputPerM ?? null,
        live: true,
        local: false,
      });
    }
    return options.length ? options : null;
  } catch {
    return null;
  }
}

export async function fetchOllamaLive(): Promise<ModelOption[]> {
  try {
    const res = await fetch(`${OLLAMA_BASE_URL()}/api/tags`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return [];
    const json = (await res.json()) as { models?: Array<{ name: string; details?: { parameter_size?: string } }> };
    return (json.models ?? []).map((m) => ({
      id: `ollama/${m.name}`,
      label: `${m.name}${m.details?.parameter_size ? ` (${m.details.parameter_size})` : ""}`,
      provider: "ollama (local)",
      providerKind: "ollama" as ModelProviderKind,
      context: 32768,
      tools: /qwen3|llama3\.2|llama3\.1|mistral|hermes/i.test(m.name),
      reasoning: /qwen3|deepseek-r1/i.test(m.name),
      vision: /vision|llava|gemma3/i.test(m.name),
      inputPerM: 0,
      outputPerM: 0,
      live: true,
      local: true,
    }));
  } catch {
    return [];
  }
}

function configuredCustomModels(): ModelOption[] {
  const out: ModelOption[] = [];
  if (keys.openaiCompatible()) {
    const id = process.env.OPENAI_MODEL || "gpt-4o-mini";
    out.push({
      id: `openai-compat/${id}`,
      label: `${id} (Custom Endpoint)`,
      provider: OPENAI_COMPAT_BASE_URL(),
      providerKind: "openai-compatible",
      context: 128000,
      tools: true,
      reasoning: false,
      vision: false,
      inputPerM: null,
      outputPerM: null,
      live: true,
      local: false,
    });
  }
  out.push({
    id: "mock/mock-model",
    label: "Mock Model (Local Deterministic)",
    provider: "mock",
    providerKind: "mock",
    context: 128000,
    tools: true,
    reasoning: false,
    vision: false,
    inputPerM: null,
    outputPerM: null,
    live: true,
    local: true,
  });
  return out;
}

/** The multi-provider catalog (Nebius + Local Ollama + Custom OpenAI-compatible + Mock). */
export async function listModels(fresh = false): Promise<ModelOption[]> {
  const cached = g.__opencrewbotModels;
  if (!fresh && cached && Date.now() - cached.at < LIVE_TTL_MS) return cached.options;
  const [nebiusLive, ollamaLive] = await Promise.all([fetchNebiusLive(), fetchOllamaLive()]);
  const nebius = nebiusLive ?? staticOptions;
  const custom = configuredCustomModels();
  const merged = [...ollamaLive, ...custom, ...nebius].sort(
    (a, b) => Number(Boolean(b.local && b.live)) - Number(Boolean(a.local && a.live)) || Number(b.tools) - Number(a.tools) || a.id.localeCompare(b.id),
  );
  if (nebiusLive || ollamaLive.length) g.__opencrewbotModels = { at: Date.now(), options: merged };
  return merged;
}

export async function findModel(id: string): Promise<ModelOption | undefined> {
  return (await listModels()).find((m) => m.id === id) ?? staticOptions.find((m) => m.id === id);
}

export function inferProviderKind(modelId: string): ModelProviderKind {
  if (modelId === "mock" || modelId.startsWith("mock/")) return "mock";
  if (modelId.startsWith("ollama/")) return "ollama";
  if (modelId.startsWith("openai-compat/")) return "openai-compatible";
  return "nebius";
}

export function costUsd(model: ModelOption | undefined, input: number, output: number): number | null {
  if (!model || model.inputPerM === null || model.outputPerM === null) return null;
  if (model.inputPerM === 0 && model.outputPerM === 0) return 0;
  return (input * model.inputPerM + output * model.outputPerM) / 1e6;
}
