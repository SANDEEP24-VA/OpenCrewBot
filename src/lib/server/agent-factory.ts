// Dynamic Agent Factory: builds, validates, previews, persists, edits, and
// safely deletes specialized agents from natural-language specifications.
// Never executes arbitrary generated code.
import { z } from "zod";
import type { ApprovalMode, Bot, BotInput } from "@/lib/shared/types";
import { listActiveTasksForBot } from "./db";
import { InputError } from "./errors";
import { DEFAULT_MODEL } from "./models";
import { generateTextWithFallback } from "./providers";
import { listSkills } from "./skills";

export const GeneratedAgentSchema = z.object({
  name: z.string().min(2).max(40),
  title: z.string().min(2).max(40),
  description: z.string().min(10).max(200),
  instructions: z.string().min(20).max(8000),
  emoji: z.string().min(1).max(8).default("🤖"),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#3b82f6"),
  model: z.string().min(1).default(DEFAULT_MODEL),
  tools: z.object({
    webSearch: z.boolean(),
    memory: z.boolean(),
    codeMode: z.boolean(),
    browser: z.boolean(),
    askUser: z.boolean(),
  }),
  skills: z.array(z.string()).default([]),
  capabilities: z.array(z.string()).min(1).max(12),
  expectedOutputFormat: z.string().min(2).max(100).default("markdown_report"),
  approval: z.enum(["ask", "controlled", "full"]).default("ask"),
});

const PALETTE = ["#3b82f6", "#f59e0b", "#ec4899", "#22c55e", "#8b5cf6", "#14b8a6", "#ef4444", "#0ea5e9"];

function deterministicSynthesize(promptText: string): BotInput {
  const clean = promptText.trim();
  const lower = clean.toLowerCase();

  // Extract a readable name & role from NL phrasing like "Create a university admissions research specialist..."
  const roleMatch = clean.match(/(?:create|build|make|add)\s+(?:an?\s+)?([a-z0-9\s/-]{3,42}?)(?:\s+(?:who|that|to|for|specializing)\b|[.,]|$)/i);
  const rawRole = roleMatch?.[1]?.trim() || "Domain Specialist";
  const words = rawRole.split(/\s+/).filter(Boolean);
  const title = words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ").slice(0, 40);

  // Pick a crisp 1-word handle-friendly agent name
  let name = "Envoy";
  if (/admission|university|academic|education/i.test(lower)) name = "Scholar";
  else if (/legal|compliance|policy/i.test(lower)) name = "Lex";
  else if (/sales|outreach|lead/i.test(lower)) name = "Pulse";
  else if (/finance|budget|pricing/i.test(lower)) name = "Sterling";
  else if (/data|analytics|sql|csv/i.test(lower)) name = "Vector";
  else if (/code|engineer|github|security/i.test(lower)) name = "Sentinel";
  else if (/marketing|brand|content/i.test(lower)) name = "Muse";
  else if (words.length > 0) name = words[0].charAt(0).toUpperCase() + words[0].slice(1).toLowerCase();

  const needsWeb = /research|investigate|search|market|competitor|universit|web|verify|evidence/i.test(lower);
  const needsCode = /calculat|model|csv|xlsx|data|code|analy/i.test(lower);
  const needsBrowser = /browser|portal|scrape|form|click/i.test(lower);
  const approval: ApprovalMode = /full access|autonomous/i.test(lower)
    ? "full"
    : /controlled|read-only|safe/i.test(lower)
      ? "controlled"
      : "ask";

  const validSkillIds = new Set(listSkills().map((s) => s.id));
  const skills: string[] = [];
  if (/market|research|universit|evidence|investigat/i.test(lower) && validSkillIds.has("market-research")) skills.push("market-research");
  if (/compar|competitor|benchmark/i.test(lower) && validSkillIds.has("competitor-analysis")) skills.push("competitor-analysis");
  if (/report|present|brief|structur/i.test(lower) && validSkillIds.has("presentation-creation")) skills.push("presentation-creation");
  if (/data|csv|xlsx|metric/i.test(lower) && validSkillIds.has("data-analysis")) skills.push("data-analysis");
  if (/code|github|review/i.test(lower) && validSkillIds.has("code-review")) skills.push("code-review");
  if (/financ|budget|pricing/i.test(lower) && validSkillIds.has("financial-modelling")) skills.push("financial-modelling");
  if (/lead|prospect/i.test(lower) && validSkillIds.has("lead-generation")) skills.push("lead-generation");
  if (/email|outreach/i.test(lower) && validSkillIds.has("email-drafting")) skills.push("email-drafting");

  const capabilities = [
    ...(needsWeb ? ["research", "evidence_collection"] : []),
    ...(needsCode ? ["quantitative_analysis"] : []),
    ...(skills.length ? skills : ["domain_analysis"]),
    "structured_reporting",
  ];

  const color = PALETTE[clean.length % PALETTE.length];
  const emoji = /universit|admission|scholar/i.test(lower)
    ? "🎓"
    : /code|engineer/i.test(lower)
      ? "🛠️"
      : /financ/i.test(lower)
        ? "💹"
        : /data/i.test(lower)
          ? "📊"
          : "🤖";

  return {
    name: name.slice(0, 40),
    title,
    description: `${title}: ${clean}`.slice(0, 200),
    instructions: [
      `Role: ${title}.`,
      `Mandate: ${clean}`,
      "Operating rules:",
      "- Ground every factual claim in verified evidence, source URLs, and timestamps.",
      "- Clearly separate verified facts from unverified or unavailable details.",
      "- Persist durable findings and user preferences to memory without storing secrets.",
      "- Request human approval before executing external write actions.",
    ].join("\n"),
    emoji,
    color,
    model: DEFAULT_MODEL,
    tools: {
      webSearch: needsWeb,
      memory: true,
      codeMode: needsCode,
      browser: needsBrowser,
      askUser: true,
    },
    skills,
    capabilities: [...new Set(capabilities)],
    expectedOutputFormat: /json/i.test(lower) ? "structured_json" : "markdown_report",
    approval,
    pinned: false,
  };
}

export async function previewAgentFromNaturalLanguage(promptText: string): Promise<{
  config: BotInput;
  source: "model" | "synthesizer";
  warnings: string[];
}> {
  const clean = promptText.trim();
  if (clean.length < 10) throw new InputError("Describe the agent's role and capabilities in at least 10 characters.");

  const availableSkills = listSkills().map((s) => `${s.id} (${s.name})`).join(", ");
  const fallback = deterministicSynthesize(clean);

  // Try live model synthesis when configured; validate strictly with Zod.
  const dummyBot: Bot = {
    id: "factory",
    name: "Factory",
    handle: "factory",
    title: "Agent Architect",
    description: "",
    instructions: "",
    emoji: "🏭",
    color: "#3b82f6",
    model: DEFAULT_MODEL,
    tools: { webSearch: false, memory: false, codeMode: false, browser: false, askUser: false },
    connections: [],
    skills: [],
    capabilities: [],
    approval: "ask",
    pinned: false,
    createdAt: new Date().toISOString(),
  };

  const llm = await generateTextWithFallback({
    bot: dummyBot,
    system: "You generate safe, validated JSON configurations for specialized AI agents. Return ONLY valid JSON.",
    prompt: [
      `Convert this request into a Bot configuration JSON:`,
      clean,
      `Available skill IDs: ${availableSkills}`,
      `Schema fields: { name, title, description (<=200 chars), instructions, emoji, color (#hex), model, tools: { webSearch, memory, codeMode, browser, askUser }, skills: string[], capabilities: string[], expectedOutputFormat, approval: "ask"|"controlled"|"full" }`,
    ].join("\n\n"),
    complexity: "low",
  });

  if (llm) {
    const match = llm.text.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        const parsed = GeneratedAgentSchema.safeParse(JSON.parse(match[0]));
        if (parsed.success) {
          const validSkills = new Set(listSkills().map((s) => s.id));
          return {
            config: {
              ...parsed.data,
              skills: parsed.data.skills.filter((s) => validSkills.has(s)),
              pinned: false,
            },
            source: "model",
            warnings: [],
          };
        }
      } catch {
        // Fall through to deterministic synthesizer
      }
    }
  }

  return {
    config: fallback,
    source: "synthesizer",
    warnings: [],
  };
}

export async function ensureBotDeletable(botId: string): Promise<void> {
  const active = await listActiveTasksForBot(botId);
  if (active.length > 0) {
    throw new InputError(`Cannot delete agent while it has ${active.length} active workflow task(s) (${active.map((t) => t.taskKey).join(", ")}). Cancel the run first.`);
  }
}
