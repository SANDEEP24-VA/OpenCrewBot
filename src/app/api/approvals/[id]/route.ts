import { decideApproval } from "@/lib/server/approvals";
import { executeWorkflowRun } from "@/lib/server/execution-engine";
import { body, handle } from "@/lib/server/http";
import { InputError } from "@/lib/server/errors";

export async function POST(request: Request, ctx: RouteContext<"/api/approvals/[id]">) {
  const { id } = await ctx.params;
  return handle(async () => {
    const payload = await body<{ decision: "approved" | "rejected" | "cancelled"; reason?: string }>(request);
    if (!["approved", "rejected", "cancelled"].includes(payload.decision)) {
      throw new InputError("Decision must be approved, rejected, or cancelled.");
    }
    const approval = await decideApproval(id, payload.decision, "owner", payload.reason);
    if (approval.runId) {
      void executeWorkflowRun(approval.runId).catch(() => {});
    }
    return { approval };
  });
}
