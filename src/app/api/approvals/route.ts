import { expireStaleApprovals, getApprovalAuditTrail } from "@/lib/server/approvals";
import { listApprovals } from "@/lib/server/db";
import { handle } from "@/lib/server/http";

export async function GET() {
  return handle(async () => {
    await expireStaleApprovals();
    const [approvals, audit] = await Promise.all([listApprovals(), getApprovalAuditTrail()]);
    return { approvals, audit };
  });
}
