import { previewAgentFromNaturalLanguage } from "@/lib/server/agent-factory";
import { body, handle } from "@/lib/server/http";
import { InputError } from "@/lib/server/errors";
import { createBot } from "@/lib/server/service";

export async function POST(request: Request) {
  return handle(async () => {
    const payload = await body<{ prompt: string; create?: boolean }>(request);
    const prompt = String(payload.prompt ?? "").trim();
    if (!prompt) throw new InputError("Provide a natural-language agent description.");
    const preview = await previewAgentFromNaturalLanguage(prompt);
    if (payload.create) {
      const bot = await createBot(preview.config);
      return { ...preview, bot };
    }
    return preview;
  });
}
