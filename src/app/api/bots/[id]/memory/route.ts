import { body, handle } from "@/lib/server/http";
import { getBot, listMemoryRecords } from "@/lib/server/db";
import { MEMORY_PROMPT_LIMIT, memoryPath, readMemory, syncManualMemoryEdit } from "@/lib/server/memory-files";
import { InputError } from "@/lib/server/service";

async function requireBot(id: string) {
  if (!(await getBot(id))) throw new InputError("That bot doesn't exist.");
}

export async function GET(_request: Request, ctx: RouteContext<"/api/bots/[id]/memory">) {
  const { id } = await ctx.params;
  return handle(async () => {
    await requireBot(id);
    const records = await listMemoryRecords("agent", id, true);
    return { content: readMemory(id, "agent"), path: memoryPath(id, "agent"), limit: MEMORY_PROMPT_LIMIT, records };
  });
}

export async function PUT(request: Request, ctx: RouteContext<"/api/bots/[id]/memory">) {
  const { id } = await ctx.params;
  return handle(async () => {
    await requireBot(id);
    const { content } = await body<{ content: string }>(request);
    if (typeof content !== "string") throw new InputError("Expected { content }.");
    const res = await syncManualMemoryEdit("agent", id, content, "owner");
    return { content: res.content, recordsUpdated: res.recordsUpdated };
  });
}
