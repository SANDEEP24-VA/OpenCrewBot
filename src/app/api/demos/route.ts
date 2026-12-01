import { runBusinessDemo, type DemoId } from "@/lib/server/demos";
import { InputError } from "@/lib/server/errors";
import { body, handle } from "@/lib/server/http";

const VALID: Set<string> = new Set([
  "demo-1-market",
  "demo-2-campaign",
  "demo-3-analytics",
  "demo-4-dev-team",
  "demo-5-routine",
  "demo-6-memory",
  "demo-7-approval",
]);

export async function POST(request: Request) {
  return handle(async () => {
    const payload = await body<{ demoId: DemoId; repo?: string }>(request);
    if (!VALID.has(payload.demoId)) throw new InputError(`Unknown demoId "${payload.demoId}".`);
    return { result: await runBusinessDemo(payload.demoId, { repo: payload.repo }) };
  });
}
