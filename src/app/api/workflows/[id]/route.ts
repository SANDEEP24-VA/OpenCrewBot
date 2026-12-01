import { body, handle } from "@/lib/server/http";
import { InputError } from "@/lib/server/errors";
import {
  cancelWorkflowRun,
  executeWorkflowRun,
  getWorkflowRunDetails,
  injectMidFlightInstruction,
} from "@/lib/server/execution-engine";

export async function GET(_request: Request, ctx: RouteContext<"/api/workflows/[id]">) {
  const { id } = await ctx.params;
  return handle(() => getWorkflowRunDetails(id));
}

export async function POST(request: Request, ctx: RouteContext<"/api/workflows/[id]">) {
  const { id } = await ctx.params;
  return handle(async () => {
    const payload = await body<{ action?: "resume" | "inject" | "cancel"; instruction?: string; cancelPendingKeys?: string[]; reason?: string }>(request);
    if (payload.action === "cancel") {
      return await cancelWorkflowRun(id, "owner", payload.reason || "Cancelled via API");
    }
    if (payload.action === "inject") {
      const instruction = String(payload.instruction ?? "").trim();
      if (!instruction) throw new InputError("Provide an instruction to inject.");
      const updated = await injectMidFlightInstruction(id, instruction, { cancelPendingKeys: payload.cancelPendingKeys });
      void executeWorkflowRun(id).catch(() => {});
      return updated;
    }
    return await executeWorkflowRun(id);
  });
}

export async function DELETE(_request: Request, ctx: RouteContext<"/api/workflows/[id]">) {
  const { id } = await ctx.params;
  return handle(() => cancelWorkflowRun(id, "owner", "Cancelled via API"));
}
