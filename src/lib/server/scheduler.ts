// Persistent Scheduled AI Workflows Engine:
// Validates cron/interval schedules, persists state in SQLite, prevents overlapping
// runs when configured, executes due workflows automatically, and recovers on restart.
import { randomUUID } from "node:crypto";
import type { ScheduledWorkflow, WorkflowRunDetails } from "@/lib/shared/types";
import { publish } from "./bus";
import { deleteScheduleRow, getSchedule, getWorkflowRun, listSchedules, saveSchedule } from "./db";
import { InputError } from "./errors";
import { createWorkflowRun, executeWorkflowRun } from "./execution-engine";

const g = globalThis as unknown as {
  __opencrewbotScheduler?: { timer?: ReturnType<typeof setInterval>; ticking: boolean };
};
const schedState = (g.__opencrewbotScheduler ??= { ticking: false });

function parseCronField(field: string, min: number, max: number): Set<number> {
  const out = new Set<number>();
  for (const part of field.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) throw new InputError(`Empty cron field token in "${field}".`);
    const [rangePart, stepPart] = trimmed.split("/");
    const step = stepPart ? Number(stepPart) : 1;
    if (!Number.isInteger(step) || step <= 0) throw new InputError(`Invalid cron step "${trimmed}".`);

    let start = min;
    let end = max;
    if (rangePart !== "*") {
      if (rangePart.includes("-")) {
        const [a, b] = rangePart.split("-").map(Number);
        if (!Number.isInteger(a) || !Number.isInteger(b) || a < min || b > max || a > b) {
          throw new InputError(`Invalid cron range "${trimmed}" (${min}-${max}).`);
        }
        start = a;
        end = b;
      } else {
        const val = Number(rangePart);
        if (!Number.isInteger(val) || val < min || val > max) {
          throw new InputError(`Invalid cron value "${trimmed}" (${min}-${max}).`);
        }
        start = val;
        end = stepPart ? max : val;
      }
    }
    for (let v = start; v <= end; v += step) out.add(v);
  }
  return out;
}

export function validateCronExpr(expr: string): { minutes: Set<number>; hours: Set<number>; dom: Set<number>; months: Set<number>; dow: Set<number> } {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) throw new InputError(`Cron expression must have 5 fields (min hour dom month dow), got "${expr}".`);
  return {
    minutes: parseCronField(parts[0], 0, 59),
    hours: parseCronField(parts[1], 0, 23),
    dom: parseCronField(parts[2], 1, 31),
    months: parseCronField(parts[3], 1, 12),
    dow: parseCronField(parts[4], 0, 6),
  };
}

export function computeNextRunAt(schedule: Pick<ScheduledWorkflow, "cronExpr" | "intervalMs">, from = new Date()): string {
  if (schedule.intervalMs && schedule.intervalMs > 0) {
    return new Date(from.getTime() + schedule.intervalMs).toISOString();
  }
  if (schedule.cronExpr) {
    const parsed = validateCronExpr(schedule.cronExpr);
    const cursor = new Date(from.getTime());
    cursor.setSeconds(0, 0);
    cursor.setMinutes(cursor.getMinutes() + 1);
    // Search up to 31 days ahead
    for (let i = 0; i < 60 * 24 * 31; i++) {
      if (
        parsed.minutes.has(cursor.getMinutes()) &&
        parsed.hours.has(cursor.getHours()) &&
        parsed.dom.has(cursor.getDate()) &&
        parsed.months.has(cursor.getMonth() + 1) &&
        parsed.dow.has(cursor.getDay())
      ) {
        return cursor.toISOString();
      }
      cursor.setMinutes(cursor.getMinutes() + 1);
    }
  }
  return new Date(from.getTime() + 3600_000).toISOString();
}

export async function createSchedule(input: {
  name: string;
  description?: string;
  cronExpr?: string;
  intervalMs?: number;
  instruction: string;
  roomId?: string;
  botId?: string;
  enabled?: boolean;
  nonOverlapping?: boolean;
}): Promise<ScheduledWorkflow> {
  if (!input.name.trim()) throw new InputError("Schedule needs a name.");
  if (!input.instruction.trim()) throw new InputError("Schedule needs an instruction.");
  if (!input.cronExpr && !input.intervalMs) throw new InputError("Provide either a cronExpr or intervalMs.");
  if (input.cronExpr) validateCronExpr(input.cronExpr);
  if (input.intervalMs !== undefined && input.intervalMs < 1000) throw new InputError("intervalMs must be at least 1000ms.");

  const now = new Date();
  const enabled = input.enabled ?? true;
  const schedule: ScheduledWorkflow = {
    id: `sch-${randomUUID().slice(0, 8)}`,
    name: input.name.trim(),
    description: input.description?.trim() ?? "",
    cronExpr: input.cronExpr?.trim(),
    intervalMs: input.intervalMs,
    instruction: input.instruction.trim(),
    roomId: input.roomId,
    botId: input.botId,
    enabled,
    nonOverlapping: input.nonOverlapping ?? true,
    status: enabled ? "active" : "paused",
    nextRunAt: enabled ? computeNextRunAt({ cronExpr: input.cronExpr, intervalMs: input.intervalMs }, now) : undefined,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
  await saveSchedule(schedule);
  publish({ type: "schedule-updated", scheduleId: schedule.id, status: schedule.status });
  return schedule;
}

export async function pauseSchedule(id: string): Promise<ScheduledWorkflow> {
  const s = await getSchedule(id);
  if (!s) throw new InputError(`Schedule "${id}" not found.`);
  s.enabled = false;
  s.status = "paused";
  s.updatedAt = new Date().toISOString();
  await saveSchedule(s);
  publish({ type: "schedule-updated", scheduleId: s.id, status: s.status });
  return s;
}

export async function resumeSchedule(id: string): Promise<ScheduledWorkflow> {
  const s = await getSchedule(id);
  if (!s) throw new InputError(`Schedule "${id}" not found.`);
  const now = new Date();
  s.enabled = true;
  s.status = "active";
  s.nextRunAt = computeNextRunAt(s, now);
  s.updatedAt = now.toISOString();
  await saveSchedule(s);
  publish({ type: "schedule-updated", scheduleId: s.id, status: s.status });
  return s;
}

export async function deleteSchedule(id: string): Promise<void> {
  await deleteScheduleRow(id);
  publish({ type: "schedule-updated", scheduleId: id, status: "deleted" });
}

export async function runScheduleTick(schedule: ScheduledWorkflow, triggerType: "schedule" | "manual"): Promise<WorkflowRunDetails | null> {
  if (schedule.nonOverlapping && schedule.lastRunId) {
    const prev = await getWorkflowRun(schedule.lastRunId);
    if (prev && ["PLANNING", "RUNNING", "WAITING_FOR_APPROVAL"].includes(prev.status)) {
      schedule.lastStatus = "skipped_overlapping";
      schedule.updatedAt = new Date().toISOString();
      await saveSchedule(schedule);
      return null;
    }
  }

  const now = new Date();
  const details = await createWorkflowRun({
    title: `[${triggerType === "schedule" ? "Scheduled" : "Manual"}] ${schedule.name}`,
    instruction: schedule.instruction,
    conversationId: schedule.roomId ? `room:${schedule.roomId}` : schedule.botId ? `dm:${schedule.botId}` : undefined,
    origin: triggerType === "schedule" ? "schedule" : "manual",
    scheduleId: schedule.id,
  });

  schedule.lastRunId = details.run.id;
  schedule.lastRunAt = now.toISOString();
  if (schedule.enabled) schedule.nextRunAt = computeNextRunAt(schedule, now);
  schedule.lastStatus = "running";
  schedule.lastError = undefined;
  schedule.updatedAt = now.toISOString();
  await saveSchedule(schedule);
  publish({ type: "schedule-updated", scheduleId: schedule.id, status: schedule.status });

  const settled = await executeWorkflowRun(details.run.id);
  const fresh = await getSchedule(schedule.id);
  if (fresh) {
    fresh.lastStatus = settled.run.status.toLowerCase();
    fresh.lastError = settled.run.error;
    fresh.status = settled.run.status === "FAILED" ? "error" : fresh.enabled ? "active" : "paused";
    fresh.updatedAt = new Date().toISOString();
    await saveSchedule(fresh);
    publish({ type: "schedule-updated", scheduleId: fresh.id, status: fresh.status });
  }
  return settled;
}

export async function processDueSchedules(now = new Date()): Promise<string[]> {
  if (schedState.ticking) return [];
  schedState.ticking = true;
  const triggered: string[] = [];
  try {
    const schedules = await listSchedules();
    const nowIso = now.toISOString();
    for (const s of schedules) {
      if (!s.enabled || s.status === "paused") continue;
      if (s.nextRunAt && s.nextRunAt <= nowIso) {
        triggered.push(s.id);
        await runScheduleTick(s, "schedule").catch(async (err) => {
          s.status = "error";
          s.lastStatus = "failed";
          s.lastError = err instanceof Error ? err.message : String(err);
          s.updatedAt = new Date().toISOString();
          await saveSchedule(s);
        });
      }
    }
  } finally {
    schedState.ticking = false;
  }
  return triggered;
}

export function startScheduler(pollMs = 15_000): void {
  if (schedState.timer) return;
  schedState.timer = setInterval(() => {
    void processDueSchedules().catch(() => {});
  }, pollMs);
  if (typeof schedState.timer.unref === "function") schedState.timer.unref();
}

export function stopScheduler(): void {
  if (schedState.timer) {
    clearInterval(schedState.timer);
    schedState.timer = undefined;
  }
}
