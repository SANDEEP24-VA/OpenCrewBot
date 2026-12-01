import { body, handle } from "@/lib/server/http";
import { listSchedules } from "@/lib/server/db";
import { createSchedule } from "@/lib/server/scheduler";

export async function GET() {
  return handle(async () => ({ schedules: await listSchedules() }));
}

export async function POST(request: Request) {
  return handle(async () => {
    const payload = await body<{
      name: string;
      description?: string;
      cronExpr?: string;
      intervalMs?: number;
      instruction: string;
      roomId?: string;
      botId?: string;
      enabled?: boolean;
      nonOverlapping?: boolean;
    }>(request);
    return { schedule: await createSchedule(payload) };
  });
}
