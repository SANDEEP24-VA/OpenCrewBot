// Reusable Skill Registry & Dynamic Discovery Engine.
// Eight structured skill manifests with required capabilities, input/output
// schemas, tool bindings, execution instructions, and validation rules.
import type { Bot, SkillManifest } from "@/lib/shared/types";

export const SKILL_REGISTRY: SkillManifest[] = [
  {
    id: "market-research",
    name: "Market Research",
    category: "intelligence",
    description: "Conducts primary and secondary market sizing, customer segment discovery, and source-cited domain analysis.",
    requiredCapabilities: ["research", "web_search"],
    inputs: {
      topic: { type: "string", description: "Target market, company, or segment to research", required: true },
      urls: { type: "string[]", description: "Optional seed URLs to inspect directly" },
    },
    outputSchema: {
      summary: "string",
      segments: "string[]",
      findings: "Array<{ claim: string; sourceUrl: string; collectedAt: string }>",
      gaps: "string[]",
    },
    tools: ["web_intel_fetch", "web_search", "read_page", "memory_add"],
    instructions: [
      "1. Fetch authoritative primary sources first (official site, documentation, public filings).",
      "2. Record the exact source URL and ISO collection timestamp for every factual finding.",
      "3. Separate verified facts from inferences and mark missing data as 'unavailable' or 'unknown'.",
    ].join("\n"),
    permissions: ["ask", "controlled", "full"],
    validationRules: ["Every factual claim must cite a source URL.", "Never invent market numbers or pricing."],
  },
  {
    id: "competitor-analysis",
    name: "Competitor Analysis",
    category: "intelligence",
    description: "Benchmarks competitors across products, public pricing, target segments, positioning, and differentiation.",
    requiredCapabilities: ["research", "competitor_analysis"],
    inputs: {
      company: { type: "string", description: "Subject company or product", required: true },
      competitors: { type: "string[]", description: "Known or discovered competitor names/URLs" },
    },
    outputSchema: {
      comparisonTable: "Markdown table with Competitor | Products | Pricing | Segment | Differentiation | Source URL",
      opportunities: "string[]",
      unknownPricingNotes: "string[]",
    },
    tools: ["web_intel_fetch", "web_search", "read_page"],
    instructions: [
      "1. Inspect each competitor's live homepage/pricing page when reachable.",
      "2. Explicitly distinguish 'unknown' (not researched yet) from 'unavailable publicly' (contact-sales/gated).",
      "3. Produce a structured Markdown comparison table plus actionable differentiation opportunities.",
    ].join("\n"),
    permissions: ["ask", "controlled", "full"],
    validationRules: ["Comparison table must include a Source URL column.", "Pricing must not be guessed if unstated."],
  },
  {
    id: "financial-modelling",
    name: "Financial Modelling",
    category: "finance",
    description: "Builds unit economics, revenue projections, funnel ROI sensitivity, and pricing scenario models.",
    requiredCapabilities: ["finance", "arithmetic"],
    inputs: {
      baselineMetrics: { type: "object", description: "Conversion rates, volume, ARPU/ticket size, and costs", required: true },
      scenarios: { type: "string[]", description: "Conservative, base, and upside assumptions" },
    },
    outputSchema: {
      assumptions: "Record<string, number | string>",
      scenarios: "Array<{ name: string; projectedRevenue: number; marginPct: number }>",
      recommendations: "string[]",
    },
    tools: ["spreadsheet_analyze", "execute_typescript"],
    instructions: [
      "1. State every assumption explicitly before computing projections.",
      "2. Compute exact math deterministically (Code Mode or spreadsheet engine) rather than mental arithmetic.",
      "3. Provide Conservative, Base, and Upside scenarios with sensitivity drivers.",
    ].join("\n"),
    permissions: ["ask", "controlled", "full"],
    validationRules: ["All numbers must trace back to stated assumptions or input columns."],
  },
  {
    id: "presentation-creation",
    name: "Presentation Creation",
    category: "communications",
    description: "Structures executive briefings, campaign decks, 30-day calendars, and stakeholder-ready narrative deliverables.",
    requiredCapabilities: ["writing", "strategy"],
    inputs: {
      audience: { type: "string", description: "Target executive or customer audience", required: true },
      keyFindings: { type: "string", description: "Upstream research or metrics to synthesize", required: true },
    },
    outputSchema: {
      outline: "Array<{ slideNumber: number; title: string; keyTakeaway: string; bullets: string[] }>",
      assets: "string[]",
    },
    tools: ["memory_add"],
    instructions: [
      "1. Lead every section/slide with an action-oriented takeaway title.",
      "2. Keep bullets crisp, evidence-linked, and tailored to the target audience.",
      "3. Include concrete campaign concepts, calendars, or asset drafts when requested.",
    ].join("\n"),
    permissions: ["ask", "controlled", "full"],
    validationRules: ["Must directly address the specified audience and constraints."],
  },
  {
    id: "email-drafting",
    name: "Email Drafting",
    category: "communications",
    description: "Drafts personalized outreach, stakeholder updates, and follow-up emails with approval-gated sending.",
    requiredCapabilities: ["writing", "outreach"],
    inputs: {
      recipientSegment: { type: "string", description: "Who the email is addressed to", required: true },
      goal: { type: "string", description: "Desired call-to-action", required: true },
    },
    outputSchema: {
      subject: "string",
      body: "string",
      cta: "string",
      approvalRequiredToSend: "boolean",
    },
    tools: ["memory_add"],
    instructions: [
      "1. Write concise, high-signal subject lines and single-CTA email bodies.",
      "2. Never send external emails automatically; always stage drafts for human approval.",
    ].join("\n"),
    permissions: ["ask", "controlled"],
    validationRules: ["External delivery requires human approval."],
  },
  {
    id: "code-review",
    name: "Code Review",
    category: "engineering",
    description: "Inspects GitHub repositories, code architecture, security risks, bugs, and produces prioritized engineering plans.",
    requiredCapabilities: ["engineering", "github"],
    inputs: {
      repo: { type: "string", description: "owner/repo or repository URL", required: true },
      focus: { type: "string", description: "Security, architecture, bugs, or performance" },
    },
    outputSchema: {
      architectureSummary: "string",
      issues: "Array<{ severity: string; file: string; description: string; recommendation: string }>",
      prioritizedPlan: "string[]",
    },
    tools: ["github_inspect", "github_file", "github_create_issue"],
    instructions: [
      "1. Fetch actual repository metadata, directory tree, and key source files before commenting.",
      "2. Cite exact file paths and observed behavior; never invent file names.",
      "3. Prioritize findings (P0 security/correctness, P1 reliability, P2 polish) and gate any write/issue/PR action behind approval.",
    ].join("\n"),
    permissions: ["ask", "controlled", "full"],
    validationRules: ["Findings must cite inspected files.", "Repository modifications require human approval."],
  },
  {
    id: "data-analysis",
    name: "Data Analysis",
    category: "analytics",
    description: "Parses CSV and XLSX spreadsheets, calculates conversion funnels, segment rollups, bottlenecks, and anomalies.",
    requiredCapabilities: ["analytics", "spreadsheet"],
    inputs: {
      filePath: { type: "string", description: "Path to CSV or XLSX dataset", required: true },
      dimensions: { type: "string[]", description: "Grouping columns (e.g., segment, channel)" },
    },
    outputSchema: {
      rowCount: "number",
      columns: "string[]",
      funnelMetrics: "Record<string, number>",
      segmentBreakdown: "Array<Record<string, unknown>>",
      bottlenecks: "string[]",
    },
    tools: ["spreadsheet_analyze"],
    instructions: [
      "1. Load and validate the spreadsheet schema and row count using spreadsheet_analyze.",
      "2. Compute exact conversion rates, drop-offs, segment averages, and revenue upside from the raw columns.",
      "3. Reference exact column names in every conclusion.",
    ].join("\n"),
    permissions: ["ask", "controlled", "full"],
    validationRules: ["No hardcoded metrics; every number must come from parsed rows."],
  },
  {
    id: "lead-generation",
    name: "Lead Generation",
    category: "growth",
    description: "Identifies target customer profiles, channel acquisition hooks, qualification criteria, and outreach pipelines.",
    requiredCapabilities: ["growth", "research"],
    inputs: {
      icp: { type: "string", description: "Ideal Customer Profile", required: true },
      geography: { type: "string", description: "Target region or market" },
    },
    outputSchema: {
      icpCriteria: "string[]",
      channels: "Array<{ channel: string; tactic: string; expectedConversionNote: string }>",
      qualificationRubric: "string[]",
    },
    tools: ["web_intel_fetch", "web_search", "memory_add"],
    instructions: [
      "1. Define concrete ICP qualification attributes and measurable intent signals.",
      "2. Pair each acquisition channel with specific hooks and funnel hand-off criteria.",
    ].join("\n"),
    permissions: ["ask", "controlled", "full"],
    validationRules: ["Distinguish real discovered leads from ICP templates."],
  },
];

export function listSkills(): SkillManifest[] {
  return SKILL_REGISTRY;
}

export function getSkill(id: string): SkillManifest | undefined {
  return SKILL_REGISTRY.find((s) => s.id === id);
}

/**
 * Dynamically selects the most relevant skills for a given task description
 * and agent profile using keyword + capability + assigned skill matching.
 */
export function discoverSkillsForTask(taskDescription: string, agent?: Bot, explicitSkillIds?: string[]): SkillManifest[] {
  const chosen = new Map<string, SkillManifest>();
  for (const id of explicitSkillIds ?? []) {
    const s = getSkill(id);
    if (s) chosen.set(s.id, s);
  }

  const lower = taskDescription.toLowerCase();
  const keywordMap: Record<string, RegExp> = {
    "market-research": /market|research|segment|university|meetuniversity|overview|industry|audience/,
    "competitor-analysis": /competitor|benchmark|pricing|differentiation|landscape|compare|rival/,
    "financial-modelling": /financial|revenue|roi|unit economics|pricing model|forecast|budget|margin/,
    "presentation-creation": /campaign|calendar|presentation|deck|brief|strategy|creative|30-day|aspirations/,
    "email-drafting": /email|outreach|draft|newsletter|follow-up/,
    "code-review": /github|repo|code|audit|bug|issue|pr|architecture|refactor/,
    "data-analysis": /csv|xlsx|spreadsheet|funnel|conversion|analytics|segment|bottleneck|metric/,
    "lead-generation": /lead|prospect|icp|acquisition|growth|pipeline|class 11|student/,
  };

  for (const skill of SKILL_REGISTRY) {
    const regex = keywordMap[skill.id];
    const agentHasSkill = agent?.skills.includes(skill.id);
    if ((regex && regex.test(lower)) || (agentHasSkill && chosen.size < 2)) {
      chosen.set(skill.id, skill);
    }
  }

  return [...chosen.values()];
}

export function formatSkillsForPrompt(skills: SkillManifest[]): string {
  if (!skills.length) return "";
  return skills
    .map(
      (s) =>
        `### Skill: ${s.name} (\`${s.id}\`)\n${s.description}\nTools: ${s.tools.join(", ")}\nInstructions:\n${s.instructions}\nValidation: ${s.validationRules.join(" | ")}`,
    )
    .join("\n\n");
}
