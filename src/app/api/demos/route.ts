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


const DEMO_META: Record<string, { name: string; summary: string }> = {
  "demo-1-market": { name: "MeetUniversity Market Research", summary: "Live source acquisition + synthesis" },
  "demo-2-campaign": { name: "Campaign Planner", summary: "Multi-agent campaign draft" },
  "demo-3-analytics": { name: "Spreadsheet Analytics", summary: "Real CSV/XLSX calculation provenance" },
  "demo-4-dev-team": { name: "GitHub Dev Team", summary: "Genuine repository inspection" },
  "demo-5-routine": { name: "Scheduled Routine", summary: "Scheduled workflow" },
  "demo-6-memory": { name: "Memory", summary: "Restart persistence + edited preference" },
  "demo-7-approval": { name: "Human Rejection", summary: "Zero side effects after rejection" },
};

export async function GET() {
  const demos = [...VALID].map((id) => ({ id, ...(DEMO_META[id] ?? {}) }));
  return handle(async () => ({ demos, count: demos.length, meetUniversity: true }));
}

export async function POST(request: Request) {
  return handle(async () => {
    const payload = await body<{ demoId: DemoId; repo?: string }>(request);
    if (!VALID.has(payload.demoId)) throw new InputError(`Unknown demoId "${payload.demoId}".`);
    return { result: await runBusinessDemo(payload.demoId, { repo: payload.repo }) };
  });
}
