import { body, handle } from "@/lib/server/http";
import { listWorkflowRuns } from "@/lib/server/db";
import { InputError } from "@/lib/server/errors";
import { createWorkflowRun, executeWorkflowRun } from "@/lib/server/execution-engine";
import { planInstruction } from "@/lib/server/planner";

export async function GET() {
  return handle(async () => ({ runs: await listWorkflowRuns(50) }));
}

export async function POST(request: Request) {
  return handle(async () => {
    const payload = await body<{
      instruction: string;
      title?: string;
      projectId?: string;
      conversationId?: string;
      idempotencyKey?: string;
      planOnly?: boolean;
      wait?: boolean;
    }>(request);

    const instruction = String(payload.instruction ?? "").trim();
    if (!instruction) throw new InputError("Provide a business instruction.");

    if (payload.planOnly) {
      return await planInstruction(instruction);
    }

    const details = await createWorkflowRun({
      instruction,
      title: payload.title,
      projectId: payload.projectId,
      conversationId: payload.conversationId,
      idempotencyKey: payload.idempotencyKey,
      origin: "api",
    });

    if (payload.wait) {
      return await executeWorkflowRun(details.run.id);
    }

    void executeWorkflowRun(details.run.id).catch(() => {});
    return details;
  });
}
