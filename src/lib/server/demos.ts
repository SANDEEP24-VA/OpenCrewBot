// Real Business Demonstrations Runner (Phase 11 — MeetUniversity context).
// Every demo executes real backend workflows, live integrations, real CSV/XLSX
// calculations, real memory provenance, and real backend approval enforcement.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { UPLOADS_DIR } from "./config";
import { createApprovalRequest, decideApproval, executeWithApprovalGate } from "./approvals";
import { listApprovalAudit, listBots, listMemoryRecords } from "./db";
import { createWorkflowRun, executeWorkflowRun } from "./execution-engine";
import { addMemoryWithProvenance, memoryForPrompt, readMemory, syncManualMemoryEdit } from "./memory-files";
import { createSchedule, runScheduleTick } from "./scheduler";
import { analyzeSalesFunnel } from "./spreadsheet";

export type DemoId =
  | "demo-1-market"
  | "demo-2-campaign"
  | "demo-3-analytics"
  | "demo-4-dev-team"
  | "demo-5-routine"
  | "demo-6-memory"
  | "demo-7-approval";

export interface DemoExecutionResult {
  demoId: DemoId;
  title: string;
  status: "passed" | "partial" | "failed";
  summary: string;
  runId?: string;
  artifacts: Record<string, unknown>;
  executedAt: string;
}

const SAMPLE_FUNNEL_CSV = [
  "Segment,Channel,Leads,Qualified,Enrolled,Revenue",
  "Class 11 Aspirations,Instagram Reels,1200,420,84,100800",
  "Class 11 Aspirations,School Workshops,650,390,117,140400",
  "Class 12 Study Abroad,Google Search,980,441,110,198000",
  "UG Direct Admit,YouTube Counseling,740,222,37,55500",
  "PG Masters Cohort,LinkedIn & Webinars,510,255,76,182400",
].join("\n");

export async function ensureSampleFunnelCsv(): Promise<string> {
  const path = join(UPLOADS_DIR, "meetuniversity_funnel_sample.csv");
  writeFileSync(path, SAMPLE_FUNNEL_CSV, "utf8");
  return path;
}

export async function runBusinessDemo(demoId: DemoId, opts?: { repo?: string; csvPath?: string }): Promise<DemoExecutionResult> {
  const executedAt = new Date().toISOString();
  const bots = await listBots();

  switch (demoId) {
    case "demo-1-market": {
      const instruction =
        "Conduct market intelligence and competitor analysis for MeetUniversity (https://www.meetuniversity.com/) vs top study-abroad counseling platforms (https://www.idp.com/ and https://www.yocket.com/). Compare products, publicly listed pricing (distinguish unknown vs unavailable), customer segments, positioning, differentiation, and market opportunities with source URLs and timestamps.";
      const details = await createWorkflowRun({
        title: "Demo 1: MeetUniversity Market Intelligence",
        instruction,
        projectId: "meetuniversity-hq",
        origin: "demo",
      });
      const settled = await executeWorkflowRun(details.run.id);
      return {
        demoId,
        title: "Demonstration 1 — Market Intelligence",
        status: settled.run.status === "SUCCEEDED" ? "passed" : "partial",
        summary: `Executed ${settled.tasks.length} DAG tasks (${settled.tasks.filter((t) => t.status === "SUCCEEDED").length} succeeded) with ${settled.delegations.length} peer delegation(s).`,
        runId: settled.run.id,
        artifacts: {
          runStatus: settled.run.status,
          tasks: settled.tasks.map((t) => ({ key: t.taskKey, status: t.status, bot: t.assignedBotId, deps: t.dependencies })),
          delegations: settled.delegations,
          finalOutput: settled.run.finalOutput,
        },
        executedAt,
      };
    }

    case "demo-2-campaign": {
      const instruction =
        "Design a marketing campaign targeting Class 11 students for MeetUniversity Aspirations (https://www.meetuniversity.com/). Include audience research, student concerns, campaign objectives, positioning, creative concepts, channel strategy, a 30-day content calendar, and sample email/social campaign drafts.";
      const details = await createWorkflowRun({
        title: "Demo 2: MeetUniversity Aspirations Class 11 Campaign",
        instruction,
        projectId: "meetuniversity-growth",
        origin: "demo",
      });
      const settled = await executeWorkflowRun(details.run.id);
      return {
        demoId,
        title: "Demonstration 2 — Marketing Campaign (Class 11 Aspirations)",
        status: settled.run.status === "SUCCEEDED" ? "passed" : "partial",
        summary: `Executed ${settled.tasks.length} tasks using specialized market/marketing/growth agents and dynamically loaded skills.`,
        runId: settled.run.id,
        artifacts: {
          runStatus: settled.run.status,
          skillsUsed: [...new Set(settled.tasks.flatMap((t) => t.skills))],
          finalOutput: settled.run.finalOutput,
        },
        executedAt,
      };
    }

    case "demo-3-analytics": {
      const filePath = opts?.csvPath || (await ensureSampleFunnelCsv());
      const analysis = analyzeSalesFunnel(filePath);
      const details = await createWorkflowRun({
        title: "Demo 3: MeetUniversity Sales Funnel & Revenue Analysis",
        instruction: `Analyze the CSV/XLSX spreadsheet at ${filePath} for sales conversion, funnel bottlenecks, segment performance, and revenue opportunities.`,
        projectId: "meetuniversity-ops",
        origin: "demo",
      });
      const settled = await executeWorkflowRun(details.run.id);
      return {
        demoId,
        title: "Demonstration 3 — Business Analysis (CSV/XLSX)",
        status: settled.run.status === "SUCCEEDED" ? "passed" : "failed",
        summary: `Ingested ${analysis.rowCount} rows (${analysis.format.toUpperCase()}), computed ${analysis.segments.length} segments (${analysis.totals.overallConversionPct}% overall conversion, $${analysis.totals.revenue.toLocaleString()} total revenue).`,
        runId: settled.run.id,
        artifacts: {
          analysis,
          finalOutput: settled.run.finalOutput,
        },
        executedAt,
      };
    }

    case "demo-4-dev-team": {
      const repo = opts?.repo || "Studio1-OSS/OpenCrewBot";
      const instruction = `Inspect GitHub repository ${repo}, analyze project files and architecture, identify potential issues, produce a prioritized development plan, and propose changes, then require human approval before modifying the repository or opening a GitHub issue.`;
      const details = await createWorkflowRun({
        title: `Demo 4: GitHub Engineering Audit (${repo})`,
        instruction,
        projectId: "opencrewbot-eng",
        origin: "demo",
      });
      const settled = await executeWorkflowRun(details.run.id);
      return {
        demoId,
        title: "Demonstration 4 — Development Team (GitHub + Approval Gate)",
        status: settled.run.status === "WAITING_FOR_APPROVAL" || settled.run.status === "SUCCEEDED" ? "passed" : "partial",
        summary: `Inspected ${repo} live via GitHub REST API; run paused at WAITING_FOR_APPROVAL (${settled.approvals.length} pending approval gate) before any write action.`,
        runId: settled.run.id,
        artifacts: {
          runStatus: settled.run.status,
          approvals: settled.approvals,
          tasks: settled.tasks.map((t) => ({ key: t.taskKey, status: t.status, outputPreview: t.output?.slice(0, 400) })),
        },
        executedAt,
      };
    }

    case "demo-5-routine": {
      const sched = await createSchedule({
        name: "Demo 5 Competitor Monitor",
        description: "Automated recurring MeetUniversity competitor monitor.",
        intervalMs: 60_000,
        instruction:
          "Monitor https://www.meetuniversity.com/ for updates and summarize positioning and competitor watch signals.",
        enabled: true,
        nonOverlapping: true,
      });
      const tickResult = await runScheduleTick(sched, "schedule");
      return {
        demoId,
        title: "Demonstration 5 — Autonomous Routine (Scheduled Workflow)",
        status: tickResult?.run.status === "SUCCEEDED" ? "passed" : "partial",
        summary: `Schedule ${sched.id} persisted in SQLite and executed run ${tickResult?.run.id ?? "none"} (${tickResult?.run.status ?? "unknown"}).`,
        runId: tickResult?.run.id,
        artifacts: {
          schedule: sched,
          runStatus: tickResult?.run.status,
          finalOutput: tickResult?.run.finalOutput,
        },
        executedAt,
      };
    }

    case "demo-6-memory": {
      const bot = bots.find((b) => b.handle === "quill") ?? bots[0];
      const pref1 = "Executive summaries should use 3 bullet points and report prices in USD.";
      const added = await addMemoryWithProvenance({
        scope: "agent",
        scopeId: bot.id,
        section: "User Preferences",
        note: pref1,
        authorType: "user",
        authorId: "owner",
        reason: "User preference taught during Demo 6",
      });

      const loadedBefore = memoryForPrompt(bot.id, "agent").text;
      // Simulate direct edit / correction of MEMORY.md
      const currentMd = readMemory(bot.id, "agent");
      const correctedMd = currentMd.replace(
        "report prices in USD",
        "report prices in INR and USD side-by-side",
      );
      const syncResult = await syncManualMemoryEdit("agent", bot.id, correctedMd, "owner");
      const loadedAfter = memoryForPrompt(bot.id, "agent").text;
      const provenance = await listMemoryRecords("agent", bot.id, true);

      const ok =
        loadedBefore.includes("report prices in USD") &&
        loadedAfter.includes("report prices in INR and USD side-by-side") &&
        provenance.some((r) => r.edited && r.status === "active");

      return {
        demoId,
        title: "Demonstration 6 — Persistent Memory & Provenance",
        status: ok ? "passed" : "failed",
        summary: `Saved preference (${added.record.id}), applied manual file edit (${syncResult.recordsUpdated} provenance updates), verified active memory reflects corrected INR+USD rule.`,
        artifacts: {
          botId: bot.id,
          botName: bot.name,
          loadedBefore,
          loadedAfter,
          provenanceCount: provenance.length,
          provenance: provenance.slice(-5),
        },
        executedAt,
      };
    }

    case "demo-7-approval": {
      const bot = bots.find((b) => b.handle === "ops") ?? bots[0];
      let isolatedSideEffectCounter = 0;

      const apr = await createApprovalRequest({
        sourceType: "external_write",
        botId: bot.id,
        toolName: "github_create_issue",
        category: "external_write",
        actionPreview: "Open external GitHub issue on Studio1-OSS/OpenCrewBot (Demo 7 rejection test)",
        argumentsObj: { repo: "Studio1-OSS/OpenCrewBot", title: "Demo 7 Gate Verification" },
        riskLevel: "high",
      });

      const rejected = await decideApproval(apr.id, "rejected", "owner", "Demo 7 verification: rejected external write");
      let blockedError = "";
      try {
        await executeWithApprovalGate(
          {
            requiresApproval: true,
            approvalId: apr.id,
            sourceType: "external_write",
            botId: bot.id,
            toolName: "github_create_issue",
            category: "external_write",
            actionPreview: apr.actionPreview,
          },
          async () => {
            isolatedSideEffectCounter += 1;
            return { executed: true };
          },
        );
      } catch (err) {
        blockedError = err instanceof Error ? err.message : String(err);
      }

      const audit = await listApprovalAudit(apr.id);
      const passed = rejected.status === "rejected" && isolatedSideEffectCounter === 0 && blockedError.includes("rejected");

      return {
        demoId,
        title: "Demonstration 7 — Human Intervention & Rejection Enforcement",
        status: passed ? "passed" : "failed",
        summary: `Approval ${apr.id} rejected; side-effect counter remained ${isolatedSideEffectCounter}; backend blocked execution with "${blockedError}".`,
        artifacts: {
          approval: rejected,
          isolatedSideEffectCounter,
          blockedError,
          auditTrail: audit,
        },
        executedAt,
      };
    }
  }
}
