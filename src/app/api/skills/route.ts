import { body, handle } from "@/lib/server/http";
import { discoverSkillsForTask, listSkills } from "@/lib/server/skills";

export async function GET() {
  return handle(async () => ({ skills: listSkills() }));
}

export async function POST(request: Request) {
  return handle(async () => {
    const payload = await body<{ task: string; skillIds?: string[] }>(request);
    const matched = discoverSkillsForTask(String(payload.task ?? ""), undefined, payload.skillIds);
    return { skills: matched };
  });
}
