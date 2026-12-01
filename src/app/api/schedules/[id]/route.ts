import { body, handle } from "@/lib/server/http";
import { getSchedule } from "@/lib/server/db";
import { InputError } from "@/lib/server/errors";
import { deleteSchedule, pauseSchedule, resumeSchedule, runScheduleTick } from "@/lib/server/scheduler";

export async function POST(request: Request, ctx: RouteContext<"/api/schedules/[id]">) {
  const { id } = await ctx.params;
  return handle(async () => {
    const payload = await body<{ action: "pause" | "resume" | "trigger" }>(request);
    if (payload.action === "pause") return { schedule: await pauseSchedule(id) };
    if (payload.action === "resume") return { schedule: await resumeSchedule(id) };
    if (payload.action === "trigger") {
      const sched = await getSchedule(id);
      if (!sched) throw new InputError(`Schedule "${id}" not found.`);
      const run = await runScheduleTick(sched, "manual");
      return { schedule: await getSchedule(id), run };
    }
    throw new InputError("Action must be pause, resume, or trigger.");
  });
}

export async function DELETE(_request: Request, ctx: RouteContext<"/api/schedules/[id]">) {
  const { id } = await ctx.params;
  return handle(() => deleteSchedule(id));
}
