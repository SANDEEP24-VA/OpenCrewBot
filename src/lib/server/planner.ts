// Chief of Staff: transforms a complex business instruction into a validated,
// dependency-aware DAG ExecutionPlan using structured Zod validation, DAG
// cycle/integrity checks, and bounded repair/fallback.
import { z } from "zod";
import type { Bot, ExecutionPlan, PlanTaskSpec, TaskComplexity } from "@/lib/shared/types";
import { listBots } from "./db";

export const PlanTaskSchema = z.object({
  taskKey: z.string().min(1).max(64).regex(/^[a-zA-Z0-9_-]+$/),
  title: z.string().min(2).max(120),
  description: z.string().min(5).max(4000),
  assignedBotId: z.string().min(1),
  taskType: z.string().min(1).max(60),
  priority: z.number().int().min(1).max(100).default(50),
  complexity: z.enum(["low", "medium", "high"]).default("medium"),
  dependencies: z.array(z.string()).default([]),
  approvalRequired: z.boolean().default(false),
  approvalReason: z.string().optional(),
  expectedOutput: z.string().optional(),
  skills: z.array(z.string()).default([]),
  timeoutMs: z.number().int().min(5000).max(300_000).default(60_000),
});

export const ExecutionPlanSchema = z.object({
  objective: z.string().min(3).max(2000),
  constraints: z.array(z.string()).default([]),
  deliverables: z.array(z.string()).default([]),
  requiredCapabilities: z.array(z.string()).default([]),
  tasks: z.array(PlanTaskSchema).min(1).max(20),
});

export interface PlanValidationResult {
  valid: boolean;
  errors: string[];
  topologicalOrder: string[];
}

export function validateExecutionPlan(plan: ExecutionPlan, bots: Bot[]): PlanValidationResult {
  const errors: string[] = [];
  const botIds = new Set(bots.map((b) => b.id));
  const keys = new Set<string>();

  if (!plan.tasks.length) {
    errors.push("Plan must contain at least one task.");
    return { valid: false, errors, topologicalOrder: [] };
  }

  for (const t of plan.tasks) {
    if (keys.has(t.taskKey)) errors.push(`Duplicate taskKey "${t.taskKey}".`);
    keys.add(t.taskKey);
    if (!botIds.has(t.assignedBotId)) errors.push(`Task "${t.taskKey}" references unknown bot "${t.assignedBotId}".`);
    if (t.dependencies.includes(t.taskKey)) errors.push(`Task "${t.taskKey}" cannot depend on itself.`);
  }

  for (const t of plan.tasks) {
    for (const dep of t.dependencies) {
      if (!keys.has(dep)) errors.push(`Task "${t.taskKey}" depends on missing taskKey "${dep}".`);
    }
  }

  // Topological sort (Kahn's algorithm) to detect cycles and verify execution order.
  const inDegree = new Map<string, number>();
  const children = new Map<string, string[]>();
  for (const t of plan.tasks) {
    const validDeps = t.dependencies.filter((d) => keys.has(d) && d !== t.taskKey);
    inDegree.set(t.taskKey, new Set(validDeps).size);
    for (const d of new Set(validDeps)) {
      const list = children.get(d) ?? [];
      list.push(t.taskKey);
      children.set(d, list);
    }
  }

  const queue = plan.tasks.filter((t) => (inDegree.get(t.taskKey) ?? 0) === 0).map((t) => t.taskKey);
  const order: string[] = [];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    order.push(curr);
    for (const child of children.get(curr) ?? []) {
      const nextDeg = (inDegree.get(child) ?? 0) - 1;
      inDegree.set(child, nextDeg);
      if (nextDeg === 0) queue.push(child);
    }
  }

  if (order.length !== keys.size) {
    errors.push("Task dependency graph contains a cycle or unreachable state.");
  }

  return { valid: errors.length === 0, errors, topologicalOrder: order };
}

function matchBestBot(bots: Bot[], wantedCapabilities: string[], fallback?: Bot): Bot {
  if (!bots.length) throw new Error("No agents exist in the workspace to assign tasks.");
  let best = fallback ?? bots[0];
  let bestScore = -1;
  for (const bot of bots) {
    const haystack = `${bot.name} ${bot.title} ${bot.description} ${bot.capabilities.join(" ")} ${bot.skills.join(" ")}`.toLowerCase();
    let score = 0;
    for (const cap of wantedCapabilities) {
      if (haystack.includes(cap.toLowerCase())) score += 2;
    }
    if (score > bestScore) {
      bestScore = score;
      best = bot;
    }
  }
  return best;
}

/** Bounded repair for malformed or partially invalid model plans. */
export function repairExecutionPlan(raw: ExecutionPlan, bots: Bot[]): ExecutionPlan {
  const botById = new Map(bots.map((b) => [b.id, b]));
  const botByHandle = new Map(bots.map((b) => [b.handle.toLowerCase(), b]));
  const seenKeys = new Set<string>();

  const repairedTasks: PlanTaskSpec[] = [];
  for (let i = 0; i < raw.tasks.length; i++) {
    const t = raw.tasks[i];
    let key = (t.taskKey || `task_${i + 1}`).replace(/[^a-zA-Z0-9_-]/g, "_");
    while (seenKeys.has(key)) key = `${key}_${i + 1}`;
    seenKeys.add(key);

    let assigned = botById.get(t.assignedBotId) ?? botByHandle.get(t.assignedBotId.toLowerCase());
    if (!assigned) {
      assigned = matchBestBot(bots, [t.taskType, t.title, ...(t.skills ?? [])]);
    }

    repairedTasks.push({
      ...t,
      taskKey: key,
      assignedBotId: assigned.id,
      dependencies: [...new Set(t.dependencies)].filter((d) => d !== key),
    });
  }

  // Strip dependencies pointing to unknown taskKeys
  const validKeys = new Set(repairedTasks.map((t) => t.taskKey));
  for (const t of repairedTasks) {
    t.dependencies = t.dependencies.filter((d) => validKeys.has(d));
  }

  // Break any remaining cycles by removing back-edges in task order
  const indexByKey = new Map(repairedTasks.map((t, idx) => [t.taskKey, idx]));
  for (const t of repairedTasks) {
    const myIdx = indexByKey.get(t.taskKey)!;
    t.dependencies = t.dependencies.filter((d) => (indexByKey.get(d) ?? Infinity) < myIdx);
  }

  return {
    ...raw,
    plannerSource: "repaired",
    tasks: repairedTasks,
  };
}

function extractConstraints(instruction: string): string[] {
  const constraints: string[] = [];
  if (/source|url|cite|evidence/i.test(instruction)) constraints.push("Include verifiable source URLs and collection timestamps.");
  if (/approv|confirm|permission|before\s+(send|modif|write|post|push)/i.test(instruction)) {
    constraints.push("Require human approval prior to external write or modification actions.");
  }
  if (/unknown|unavailable|fabricat|accurate/i.test(instruction)) {
    constraints.push("Clearly distinguish unknown or unavailable data; never fabricate metrics.");
  }
  if (/csv|xlsx|spreadsheet|funnel|revenue/i.test(instruction)) {
    constraints.push("Preserve calculation traceability back to source spreadsheet columns.");
  }
  if (!constraints.length) {
    constraints.push("Produce concrete, evidence-backed outputs with clear ownership and status.");
  }
  return constraints;
}

function extractDeliverables(instruction: string): string[] {
  const deliverables: string[] = [];
  if (/competitor|market|research|benchmark/i.test(instruction)) deliverables.push("Evidence-backed market & competitor comparison report");
  if (/campaign|calendar|content|marketing|aspirations/i.test(instruction)) deliverables.push("Campaign strategy, 30-day calendar & draft assets");
  if (/csv|xlsx|spreadsheet|funnel|conversion|analytics/i.test(instruction)) deliverables.push("Quantitative funnel & revenue analysis report");
  if (/github|repo|code|issue|pull request|development/i.test(instruction)) deliverables.push("Repository audit, prioritized fixes & implementation plan");
  if (/email|outreach|lead/i.test(instruction)) deliverables.push("Target lead list & approval-gated outreach drafts");
  if (!deliverables.length) deliverables.push("Consolidated executive deliverable");
  return deliverables;
}

/**
 * Deterministic capability-matched decomposition used in mock mode or as a
 * guaranteed valid fallback if a model fails structured plan validation.
 */
export function buildHeuristicPlan(instruction: string, bots: Bot[]): ExecutionPlan {
  const lower = instruction.toLowerCase();
  const chief = matchBestBot(bots, ["chief of staff", "planning", "orchestration", "atlas"]);
  const researcher = matchBestBot(bots, ["market research", "research", "scout"]);
  const competitor = matchBestBot(bots, ["competitor", "intelligence", "vega"], researcher);
  const marketer = matchBestBot(bots, ["marketing", "strategist", "writing", "quill"]);
  const finance = matchBestBot(bots, ["financial", "pricing", "ledger"], chief);
  const analyst = matchBestBot(bots, ["data analyst", "analytics", "prism", "spreadsheet"]);
  const engineer = matchBestBot(bots, ["software engineer", "code", "github", "forge"]);
  const ops = matchBestBot(bots, ["operations", "ops", "compliance", "approval"], chief);
  const leadGen = matchBestBot(bots, ["lead", "growth", "nova"], marketer);

  const tasks: PlanTaskSpec[] = [];
  const needsApproval = /\b(send|publish|post|create issue|commit|push|modify repo|write external|email outreach|deploy)\b/i.test(instruction);
  const requiredCaps = new Set<string>();

  // Branch 1: Market / Competitor / Web Intelligence
  if (/market|competitor|meetuniversity|research|benchmark|university|admissions|pricing/i.test(lower)) {
    requiredCaps.add("market-research");
    tasks.push({
      taskKey: "market_research",
      title: "Primary Market & Domain Research",
      description: `Investigate the target domain, customer segments, positioning, and public offerings for: ${instruction}`,
      assignedBotId: researcher.id,
      taskType: "research",
      priority: 90,
      complexity: "medium",
      dependencies: [],
      approvalRequired: false,
      expectedOutput: "Sourced market overview with URLs and timestamps.",
      skills: ["market-research"],
      timeoutMs: 60_000,
    });

    if (/competitor|compare|differentiation|benchmark|landscape/i.test(lower)) {
      requiredCaps.add("competitor-analysis");
      tasks.push({
        taskKey: "competitor_intel",
        title: "Competitor & Differentiation Benchmark",
        description: `Benchmark key competitors, product tiers, publicly listed pricing (marking unknown vs unavailable clearly), and differentiation gaps for: ${instruction}`,
        assignedBotId: competitor.id,
        taskType: "competitor_analysis",
        priority: 85,
        complexity: "high",
        dependencies: [],
        approvalRequired: false,
        expectedOutput: "Competitor comparison table with source URLs and gap analysis.",
        skills: ["competitor-analysis"],
        timeoutMs: 60_000,
      });
    }
  }

  // Branch 2: Data / Spreadsheet / Financial Analysis
  if (/csv|xlsx|spreadsheet|funnel|conversion|revenue|financial|budget|roi|pricing model/i.test(lower)) {
    if (/csv|xlsx|spreadsheet|funnel|conversion|segment|metric|data/i.test(lower)) {
      requiredCaps.add("data-analysis");
      tasks.push({
        taskKey: "data_analysis",
        title: "Quantitative Funnel & Spreadsheet Analysis",
        description: `Ingest and compute exact funnel conversion rates, segment breakdowns, bottlenecks, and revenue opportunities for: ${instruction}`,
        assignedBotId: analyst.id,
        taskType: "data_analysis",
        priority: 88,
        complexity: "high",
        dependencies: [],
        approvalRequired: false,
        expectedOutput: "Column-traceable metrics, bottleneck diagnosis, and visualization summary.",
        skills: ["data-analysis"],
        timeoutMs: 60_000,
      });
    }
    if (/financial|revenue|unit economics|pricing|budget|forecast|roi/i.test(lower)) {
      requiredCaps.add("financial-modelling");
      const deps = tasks.some((t) => t.taskKey === "data_analysis") ? ["data_analysis"] : [];
      tasks.push({
        taskKey: "financial_model",
        title: "Financial Impact & Unit Economics Model",
        description: `Build unit-economics projections, revenue uplift scenarios, and pricing/cost sensitivities grounded in collected data for: ${instruction}`,
        assignedBotId: finance.id,
        taskType: "financial_modelling",
        priority: 75,
        complexity: "high",
        dependencies: deps,
        approvalRequired: false,
        expectedOutput: "Structured financial projections with explicit assumptions.",
        skills: ["financial-modelling"],
        timeoutMs: 60_000,
      });
    }
  }

  // Branch 3: Marketing / Campaign / Presentations / Lead Gen / Email
  if (/campaign|marketing|calendar|class 11|aspirations|creative|channel|presentation|deck|lead|email/i.test(lower)) {
    requiredCaps.add("marketing-strategy");
    const researchDeps = tasks.filter((t) => ["market_research", "competitor_intel"].includes(t.taskKey)).map((t) => t.taskKey);
    const skills = ["presentation-creation"];
    if (/email/i.test(lower)) skills.push("email-drafting");
    if (/lead/i.test(lower)) skills.push("lead-generation");
    tasks.push({
      taskKey: "campaign_strategy",
      title: "Campaign Strategy, Positioning & 30-Day Plan",
      description: `Develop audience positioning, creative concepts, channel mix, 30-day content calendar, and sample campaign assets for: ${instruction}`,
      assignedBotId: /lead/i.test(lower) && !/campaign/i.test(lower) ? leadGen.id : marketer.id,
      taskType: "marketing_strategy",
      priority: 70,
      complexity: "high",
      dependencies: researchDeps,
      approvalRequired: false,
      expectedOutput: "Campaign blueprint, 30-day calendar, and ready-to-review assets.",
      skills,
      timeoutMs: 60_000,
    });
  }

  // Branch 4: Engineering / GitHub Repository Audit
  if (/github|repo|code|audit|pr|issue|refactor|bug|architecture/i.test(lower)) {
    requiredCaps.add("code-review");
    tasks.push({
      taskKey: "repo_inspection",
      title: "GitHub Repository Inspection & Code Review",
      description: `Inspect repository structure, key modules, potential bugs/security risks, and prioritized engineering improvements for: ${instruction}`,
      assignedBotId: engineer.id,
      taskType: "code_review",
      priority: 85,
      complexity: "high",
      dependencies: [],
      approvalRequired: false,
      expectedOutput: "Repository audit, prioritized backlog, and proposed change plan.",
      skills: ["code-review"],
      timeoutMs: 60_000,
    });
  }

  // Ensure at least two parallel/structured tasks if instruction was generic
  if (tasks.length === 0) {
    requiredCaps.add("research");
    requiredCaps.add("operations");
    tasks.push(
      {
        taskKey: "discover_context",
        title: "Context Discovery & Fact Gathering",
        description: `Gather relevant facts, constraints, and evidence for: ${instruction}`,
        assignedBotId: researcher.id,
        taskType: "research",
        priority: 85,
        complexity: "medium",
        dependencies: [],
        approvalRequired: false,
        expectedOutput: "Verified findings and open questions.",
        skills: ["market-research"],
        timeoutMs: 60_000,
      },
      {
        taskKey: "operational_plan",
        title: "Operational & Risk Assessment",
        description: `Assess operational execution steps, resource needs, and risks for: ${instruction}`,
        assignedBotId: ops.id,
        taskType: "operations",
        priority: 80,
        complexity: "medium",
        dependencies: [],
        approvalRequired: false,
        expectedOutput: "Actionable operational checklist and risk controls.",
        skills: [],
        timeoutMs: 60_000,
      },
    );
  }

  // Optional approval-gated external action step if requested
  if (needsApproval) {
    const upstream = tasks.map((t) => t.taskKey);
    tasks.push({
      taskKey: "external_action_gate",
      title: "Approval-Gated External Execution",
      description: `Prepare and request explicit human approval before executing external write/send/repo modification actions for: ${instruction}`,
      assignedBotId: /github|repo|issue|pr|push/i.test(lower) ? engineer.id : ops.id,
      taskType: "external_write",
      priority: 40,
      complexity: "medium",
      dependencies: upstream,
      approvalRequired: true,
      approvalReason: "External write/send/modification action requires human approval before side effects occur.",
      expectedOutput: "Approval payload preview and execution confirmation (or cancellation).",
      skills: /email/i.test(lower) ? ["email-drafting"] : [],
      timeoutMs: 60_000,
    });
  }

  // Final Chief of Staff consolidation task depending on all leaf tasks
  const leafKeys = tasks
    .map((t) => t.taskKey)
    .filter((k) => !tasks.some((other) => other.dependencies.includes(k)));

  tasks.push({
    taskKey: "consolidate_deliverable",
    title: "Executive Consolidation & Quality Verification",
    description: `Consolidate all upstream agent outputs, verify evidence/citations, resolve discrepancies, and produce the final business deliverable for: ${instruction}`,
    assignedBotId: chief.id,
    taskType: "consolidation",
    priority: 10,
    complexity: "medium" as TaskComplexity,
    dependencies: leafKeys,
    approvalRequired: false,
    expectedOutput: "Complete executive deliverable with citations, tables, and next actions.",
    skills: [],
    timeoutMs: 60_000,
  });

  return {
    objective: instruction.trim(),
    constraints: extractConstraints(instruction),
    deliverables: extractDeliverables(instruction),
    requiredCapabilities: [...requiredCaps, "consolidation"],
    plannerSource: "heuristic",
    tasks,
  };
}

/**
 * Generates and validates an ExecutionPlan. Uses structured LLM generation when
 * a live model callback is provided, with bounded validation/repair and
 * deterministic fallback.
 */
export async function planInstruction(
  instruction: string,
  opts?: {
    bots?: Bot[];
    modelGenerate?: (prompt: string) => Promise<string>;
  },
): Promise<{ plan: ExecutionPlan; validation: PlanValidationResult }> {
  const bots = opts?.bots ?? (await listBots());
  if (!bots.length) throw new Error("No agents configured.");

  if (opts?.modelGenerate) {
    const rosterText = bots
      .map((b) => `- id="${b.id}" name="${b.name}" role="${b.title}" capabilities=[${b.capabilities.join(", ")}] skills=[${b.skills.join(", ")}]`)
      .join("\n");

    const prompt = [
      "You are the Chief of Staff planner for OpenCrewBot 2.0.",
      "Decompose the user's business instruction into a valid DAG ExecutionPlan JSON object.",
      "Rules:",
      "- Return ONLY valid JSON matching: { objective, constraints, deliverables, requiredCapabilities, tasks: [{ taskKey, title, description, assignedBotId, taskType, priority, complexity, dependencies, approvalRequired, approvalReason, expectedOutput, skills, timeoutMs }] }",
      "- Use ONLY assignedBotId values from the roster below.",
      "- Independent tasks MUST have empty dependencies: [] so they run in parallel.",
      "- Dependent/synthesis tasks MUST list upstream taskKeys in dependencies.",
      "- Set approvalRequired: true for any external write, email send, repo modification, or irreversible action.",
      "",
      "Available Agents:",
      rosterText,
      "",
      `Business Instruction:\n${instruction}`,
    ].join("\n");

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const rawText = await opts.modelGenerate(
          attempt === 0 ? prompt : `${prompt}\n\nYour previous JSON failed validation. Fix all dependency/bot references and return ONLY JSON.`,
        );
        const jsonMatch = rawText.match(/\{[\s\S]*\}/);
        if (!jsonMatch) continue;
        const parsed = ExecutionPlanSchema.safeParse(JSON.parse(jsonMatch[0]));
        if (!parsed.success) continue;

        const candidate: ExecutionPlan = { ...parsed.data, plannerSource: "model" };
        const check = validateExecutionPlan(candidate, bots);
        if (check.valid) return { plan: candidate, validation: check };

        const repaired = repairExecutionPlan(candidate, bots);
        const repairedCheck = validateExecutionPlan(repaired, bots);
        if (repairedCheck.valid) return { plan: repaired, validation: repairedCheck };
      } catch {
        // Retry once, then fall back cleanly.
      }
    }
  }

  const fallback = buildHeuristicPlan(instruction, bots);
  const validation = validateExecutionPlan(fallback, bots);
  if (!validation.valid) {
    throw new Error(`Chief of Staff planner produced invalid DAG: ${validation.errors.join("; ")}`);
  }
  return { plan: fallback, validation };
}
