import { listModelUsage } from "@/lib/server/db";
import { handle } from "@/lib/server/http";
import { fetchOllamaLive, listModels } from "@/lib/server/models";

export async function GET() {
  return handle(async () => {
    const [logs, models, ollama] = await Promise.all([listModelUsage(200), listModels(), fetchOllamaLive()]);
    const totals = logs.reduce(
      (acc, l) => {
        acc.calls += 1;
        acc.inputTokens += l.inputTokens;
        acc.outputTokens += l.outputTokens;
        if (l.fallbackUsed) acc.fallbacks += 1;
        if (l.costUsd !== null) acc.knownCostUsd += l.costUsd;
        return acc;
      },
      { calls: 0, inputTokens: 0, outputTokens: 0, fallbacks: 0, knownCostUsd: 0 },
    );
    return { logs, totals, ollamaModels: ollama, modelCount: models.length };
  });
}
