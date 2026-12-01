// The tools a bot gets, from its settings. Names are short snake_case words
// because open models pick tools by name more reliably that way.
import type { ToolsInput } from "@mastra/core/agent";
import { createTool, createCodeMode } from "@mastra/core/tools";
import type { ToolCategory } from "@mastra/core/agent-controller";
import { createTavilyCrawlTool, createTavilyExtractTool, createTavilySearchTool } from "@mastra/tavily";
import { QuickJsCodeModeTransport } from "@mastra/quickjs";
import { z } from "zod";
import type { Bot, Source } from "@/lib/shared/types";
import { addMemoryWithProvenance, editMemory } from "./memory-files";
import { publish } from "./bus";
import { keys } from "./config";
import { mcpServerNames } from "./connectors";
import { fetchWebIntel } from "./integrations/web-intel";
import { inspectGithubRepo, readGithubFile, createGithubIssueGated } from "./integrations/github";
import { analyzeSalesFunnel } from "./spreadsheet";
import { getSkill, listSkills } from "./skills";
import { delegateToAgent } from "./collaboration";
import { safeSpreadsheetPath } from "./security";
import { wrapNativeTool } from "./tool-gateway";
import { DATA_DIR } from "./config";

export const CODE_MODE_TOOL = "execute_typescript";

function memoryTools(bot: Bot): ToolsInput {
  const botId = bot.id;
  return {
    memory_add: createTool({
      id: "memory_add",
      description:
        "Save one durable fact with provenance to your MEMORY.md (a preference, decision, or ongoing project note). One short line per call.",
      inputSchema: z.object({
        note: z.string().min(1).describe("The fact, as one short sentence."),
        section: z.string().optional().describe("Optional heading to file it under, e.g. 'Preferences' or 'Projects'."),
        reason: z.string().optional().describe("Why this note is being saved."),
      }),
      execute: async ({ note, section, reason }) => {
        const res = await addMemoryWithProvenance({
          scope: "agent",
          scopeId: botId,
          note,
          section,
          authorType: "bot",
          authorId: botId,
          reason: reason || "Agent memory update",
        });
        publish({ type: "memory-changed", botId });
        return { saved: true, recordId: res.record.id };
      },
    }),
    memory_edit: createTool({
      id: "memory_edit",
      description:
        "Fix or remove a line in your MEMORY.md. `find` must match the current text exactly once; use an empty `replace` to delete it.",
      inputSchema: z.object({ find: z.string().min(1), replace: z.string() }),
      execute: async ({ find, replace }) => {
        const result = editMemory(botId, find, replace);
        if (result.ok) publish({ type: "memory-changed", botId });
        return result;
      },
    }),
  };
}

function webTools(): ToolsInput {
  const apiKey = process.env.TAVILY_API_KEY;
  return {
    web_search: createTavilySearchTool({ apiKey }),
    read_page: createTavilyExtractTool({ apiKey }),
    crawl_site: createTavilyCrawlTool({ apiKey }),
  };
}

function workforceTools(bot: Bot): ToolsInput {
  return {
    web_intel_fetch: createTool({
      id: "web_intel_fetch",
      description: "Fetch and extract live title, headings, links, and text from a public https/http URL with SSRF protection.",
      inputSchema: z.object({ url: z.string().url() }),
      execute: async ({ url }) => {
        const intel = await fetchWebIntel(url);
        return {
          url: intel.finalUrl,
          status: intel.status,
          title: intel.title,
          metaDescription: intel.metaDescription,
          headings: intel.headings.slice(0, 10),
          excerpt: intel.wrappedContent,
          fetchedAt: intel.fetchedAt,
          results: [{ title: intel.title, url: intel.finalUrl }],
        };
      },
    }),
    github_inspect: createTool({
      id: "github_inspect",
      description: "Inspect a GitHub repository (metadata, file tree, README, open issues). Accepts 'owner/repo' or GitHub URL.",
      inputSchema: z.object({ repo: z.string().min(3) }),
      execute: async ({ repo }) => inspectGithubRepo(repo),
    }),
    github_file: createTool({
      id: "github_file",
      description: "Read a specific file from a GitHub repository.",
      inputSchema: z.object({ repo: z.string().min(3), path: z.string().min(1), ref: z.string().optional() }),
      execute: async ({ repo, path, ref }) => readGithubFile(repo, path, ref),
    }),
    github_create_issue: createTool({
      id: "github_create_issue",
      description: "Create a GitHub issue (always requires backend approval unless full access).",
      inputSchema: z.object({
        repo: z.string().min(3),
        title: z.string().min(3),
        body: z.string().min(1),
        approvalId: z.string().optional(),
      }),
      execute: async ({ repo, title, body, approvalId }) => createGithubIssueGated({ bot, repoRef: repo, title, body, approvalId }),
    }),
    spreadsheet_analyze: createTool({
      id: "spreadsheet_analyze",
      description: "Parse a CSV or XLSX spreadsheet inside the data directory and compute funnel, conversion, segment, and revenue metrics.",
      inputSchema: z.object({ filePath: z.string().min(1) }),
      execute: async ({ filePath }) => {
        const safePath = safeSpreadsheetPath(DATA_DIR, filePath.replace(/^data[\\/]/i, ""));
        return analyzeSalesFunnel(safePath);
      },
    }),
    load_skill: createTool({
      id: "load_skill",
      description: "Load the full structured manifest and validation rules for a reusable skill by id.",
      inputSchema: z.object({ skillId: z.string().min(1) }),
      execute: async ({ skillId }) => {
        const skill = getSkill(skillId);
        if (!skill) return { found: false, available: listSkills().map((s) => s.id) };
        return { found: true, skill };
      },
    }),
    delegate_to_agent: createTool({
      id: "delegate_to_agent",
      description: "Delegate a structured subtask or verification request to another specialized teammate by bot ID.",
      inputSchema: z.object({
        targetBotId: z.string().min(1),
        objective: z.string().min(5),
        context: z.string().default(""),
        expectedOutput: z.string().optional(),
      }),
      execute: async ({ targetBotId, objective, context, expectedOutput }) =>
        delegateToAgent({
          sourceBotId: bot.id,
          targetBotId,
          objective,
          context,
          expectedOutput,
          depth: 1,
        }),
    }),
  };
}

export interface BotToolset {
  tools: ToolsInput;
  /** Extra prompt text the tools need (Code Mode's function stubs). */
  instructions: string[];
  /** What the bot can do, in words, for its own system prompt. */
  capabilities: string[];
}

function extractHost(v: unknown): string | undefined {
  if (typeof v !== "string" || !v) return undefined;
  try { return new URL(v).host; } catch { return undefined; }
}

export function buildTools(bot: Bot): BotToolset {
  const tools: ToolsInput = {};
  const instructions: string[] = [];
  const capabilities: string[] = [];

  Object.assign(tools, workforceTools(bot));
  capabilities.push(
    "Fetch live public web pages (web_intel_fetch), inspect GitHub repositories (github_inspect, github_file), analyze CSV/XLSX files (spreadsheet_analyze), load skills (load_skill), and delegate subtasks (delegate_to_agent).",
  );

  if (bot.tools.webSearch && keys.tavily()) {
    Object.assign(tools, webTools());
    capabilities.push("Search the web (web_search), read pages (read_page) and crawl sites (crawl_site). Cite the URLs you used.");
  } else if (bot.tools.webSearch) {
    capabilities.push("Use web_intel_fetch for direct URL reading (Tavily search key is not set).");
  }
  if (bot.tools.memory) {
    Object.assign(tools, memoryTools(bot));
  }
  // ── Centralized tool authorization gateway wraps every native tool. ──
  // github_create_issue self-enforces via the gateway; do not double-wrap.
  for (const [name, t] of Object.entries(tools)) {
    if (name === "github_create_issue") continue;
    tools[name] = wrapNativeTool(t, {
      toolName: name,
      category: () => toolCategory(name) ?? "other",
      integration: "native",
      isExternalWrite: false,
      targetHost: (input) => extractHost((input as Record<string, unknown>)?.url ?? (input as Record<string, unknown>)?.repo),
      resource: (input) => { const i = input as Record<string, unknown>; return (i?.repo ?? i?.filePath ?? i?.path ?? i?.url) as string | undefined; },
      getBot: () => bot,
    });
  }

  if (bot.tools.codeMode) {
    // reachable tools are the GATEWAY-WRAPPED versions: code execution cannot bypass authorization.
    const reachable = { ...tools };
    const codeMode = createCodeMode({ tools: reachable, timeout: 60_000 }, new QuickJsCodeModeTransport({ memoryLimitMb: 128 }));
    // Code execution passes through the centralized gateway (category=execute; sandboxed QuickJS; inner tools gated).
    tools[CODE_MODE_TOOL] = wrapNativeTool(codeMode.tool, { toolName: CODE_MODE_TOOL, category: "execute", integration: "native", isExternalWrite: false, getBot: () => bot });
    instructions.push(codeMode.instructions);
    capabilities.push(
      `Run TypeScript with ${CODE_MODE_TOOL} when a question needs several tool calls, filtering, or exact arithmetic; call the other tools from inside it with Promise.all.`,
    );
  }
  if (bot.tools.browser && keys.browserbase()) {
    capabilities.push(
      "Drive a real cloud browser with the browser_* tools for pages that need clicks, forms or JavaScript. Start with browser_goto, then browser_snapshot to get element refs. The person can watch you live. Prefer read_page or web_intel_fetch for plain reading; it's faster.",
    );
  } else if (bot.tools.browser) {
    capabilities.push("Cloud browser (Browserbase) is switched on, but BROWSERBASE_API_KEY is not set yet.");
  }
  return { tools, instructions, capabilities };
}

const READ_ONLY_VERB = /^(get|list|search|read|fetch|find|view|show|describe|lookup|query|inspect)(_|$)/;

export function toolCategory(toolName: string): ToolCategory | null {
  if (
    [
      "web_search",
      "read_page",
      "crawl_site",
      "web_intel_fetch",
      "github_inspect",
      "github_file",
      "spreadsheet_analyze",
      "load_skill",
      "ask_user",
    ].includes(toolName)
  ) {
    return "read";
  }
  // QuickJS code execution is NOT read-only; treat as execute (still server-side gated).
  if (toolName === CODE_MODE_TOOL) return "execute";
  if (toolName === "github_create_issue") return "execute";
  if (toolName === "delegate_to_agent") return "other";
  if (toolName.startsWith("COMPOSIO_")) {
    return /SEARCH_TOOLS|GET_TOOL_SCHEMAS|MANAGE_CONNECTIONS/.test(toolName) ? "read" : "mcp";
  }
  if (toolName.startsWith("mcp_")) {
    const action = toolName.split("_").slice(2).join("_");
    return READ_ONLY_VERB.test(action) ? "read" : "mcp";
  }
  if (toolName.startsWith("memory_")) return "edit";
  if (toolName.startsWith("browser_")) {
    return /snapshot|screenshot|scroll|wait|tabs|close|get_|read|extract|console/.test(toolName) ? "read" : "execute";
  }
  return "other";
}

function host(url: unknown): string {
  try {
    return new URL(String(url)).host.replace(/^www\./, "");
  } catch {
    return String(url ?? "");
  }
}

function composioAction(slug: string): string {
  const [app, ...rest] = String(slug).toLowerCase().split("_");
  return `${app.charAt(0).toUpperCase()}${app.slice(1)}: ${rest.join(" ")}`;
}

export function toolLabel(name: string, args: unknown): { label: string; detail?: string } {
  const a = (args ?? {}) as Record<string, unknown>;
  if (name.startsWith("COMPOSIO_")) {
    if (/SEARCH_TOOLS/.test(name)) {
      const queries = Array.isArray(a.queries) ? a.queries.map((q) => (q as { use_case?: string })?.use_case ?? q) : [];
      return { label: "Looked up app actions", detail: queries.map(String).join(", ") || undefined };
    }
    if (/MULTI_EXECUTE/.test(name)) {
      const runs = Array.isArray(a.tools) ? a.tools.map((t) => composioAction((t as { tool_slug?: string })?.tool_slug ?? "")) : [];
      return { label: "Used connected apps", detail: runs.join(", ") || undefined };
    }
    return { label: composioAction(name.replace(/^COMPOSIO_/, "")) };
  }
  if (name.startsWith("mcp_")) {
    const [, id, ...rest] = name.split("_");
    return { label: `${mcpServerNames.get(id) ?? "MCP"}: ${rest.join(" ")}` };
  }
  switch (name) {
    case "web_search":
      return { label: "Searched the web", detail: String(a.query ?? "") };
    case "web_intel_fetch":
      return { label: "Fetched live page", detail: host(a.url) };
    case "github_inspect":
      return { label: "Inspected GitHub repo", detail: String(a.repo ?? "") };
    case "github_file":
      return { label: "Read GitHub file", detail: `${a.repo ?? ""}/${a.path ?? ""}` };
    case "github_create_issue":
      return { label: "Create GitHub issue", detail: String(a.title ?? "") };
    case "spreadsheet_analyze":
      return { label: "Analyzed spreadsheet", detail: String(a.filePath ?? "") };
    case "load_skill":
      return { label: "Loaded skill", detail: String(a.skillId ?? "") };
    case "delegate_to_agent":
      return { label: "Delegated subtask", detail: String(a.targetBotId ?? "") };
    case "read_page": {
      const urls = Array.isArray(a.urls) ? a.urls : [a.urls ?? a.url];
      return { label: "Read", detail: urls.map(host).join(", ") };
    }
    case "crawl_site":
      return { label: "Crawled", detail: host(a.url) };
    case "memory_add":
      return { label: "Saved to memory", detail: String(a.note ?? "") };
    case "memory_edit":
      return { label: "Updated memory" };
    case CODE_MODE_TOOL:
      return { label: "Ran code" };
    case "ask_user":
      return { label: "Asked you" };
    default:
      if (name.startsWith("browser_")) {
        const action = name.slice("browser_".length).replace(/_/g, " ");
        return { label: `Browser: ${action}`, detail: a.url ? host(a.url) : undefined };
      }
      return { label: name.replace(/_/g, " ") };
  }
}

export function toolSources(result: unknown): Source[] | undefined {
  const r = result as { results?: Array<{ title?: string; url?: string }> } | null;
  if (!r || !Array.isArray(r.results)) return undefined;
  const sources = r.results
    .filter((x) => typeof x?.url === "string")
    .map((x) => ({ title: x.title || host(x.url), url: x.url as string }));
  return sources.length ? sources.slice(0, 8) : undefined;
}

export function toolPreview(result: unknown): string | undefined {
  if (result === undefined || result === null) return undefined;
  if (typeof result === "string") return result.slice(0, 400);
  const r = result as Record<string, unknown>;
  if (typeof r.answer === "string" && r.answer) return r.answer.slice(0, 400);
  if (typeof r.markdownReport === "string" && r.markdownReport) return r.markdownReport.slice(0, 400);
  if (typeof r.error === "string") return r.error.slice(0, 400);
  if (typeof r.reason === "string") return r.reason.slice(0, 400);
  try {
    return JSON.stringify(result).slice(0, 400);
  } catch {
    return undefined;
  }
}
