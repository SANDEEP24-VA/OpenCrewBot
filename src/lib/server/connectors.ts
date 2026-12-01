// Turns a bot's chosen connections into tools: Composio apps share one
// session, and each MCP server gets its own client.
import type { ToolsInput } from "@mastra/core/agent";
import type { Bot } from "@/lib/shared/types";
import { composioTools } from "./composio";
import { getSetting, setSetting } from "./db";
import { publish } from "./bus";
import { listServers, mcpTools } from "./mcp-servers";
import { keys } from "./config";
import { wrapExternalToolResult } from "./security";
import { InputError } from "./errors";

const VERSION_KEY = "connections.version";

/** Changes whenever an app is connected or a server is added, so bots pick it up. */
export async function connectionsVersion(): Promise<number> {
  return (await getSetting<number>(VERSION_KEY)) ?? 0;
}

export async function connectionsChanged(): Promise<void> {
  await setSetting(VERSION_KEY, (await connectionsVersion()) + 1);
  publish({ type: "connections-changed" });
}

/** MCP server names by id, for labelling tool steps in chat. */
const g = globalThis as unknown as { __opencrewbotMcpNames?: Map<string, string> };
export const mcpServerNames = (g.__opencrewbotMcpNames ??= new Map());

export interface ConnectorToolset {
  tools: ToolsInput;
  capabilities: string[];
  close: () => Promise<void>;
}

const appName = (slug: string) => slug.charAt(0).toUpperCase() + slug.slice(1);

const READ_ONLY_VERB = /^(get|list|search|read|fetch|find|view|show|describe|lookup|query|inspect)(_|$)/i;

function externalCategory(name: string, source: string): string {
  const action = name.split("_").slice(2).join("_");
  if (source === "composio") {
    if (name.startsWith("COMPOSIO_")) return /SEARCH_TOOLS|GET_TOOL_SCHEMAS|MANAGE_CONNECTIONS/.test(name) ? "read" : "mcp";
  }
  if (READ_ONLY_VERB.test(action) || READ_ONLY_VERB.test(name)) return "read";
  return "mcp";
}

function extractTargetHost(args: unknown): string | undefined {
  const a = (args ?? {}) as Record<string, unknown>;
  for (const k of ["url", "href", "base", "host", "baseUrl", "server", "endpoint", "repo", "repository", "resource", "target"]) {
    const v = a[k];
    if (typeof v === "string" && v) {
      try { return new URL(v).host; } catch { return v; }
    }
  }
  return undefined;
}

/** Composio meta-tools that execute one or more dynamically-named provider actions. */
const COMPOSIO_MULTI_EXECUTE = /^COMPOSIO_(MULTI_EXECUTE_TOOL|EXECUTE_TOOL|MULTI_EXECUTE)$/;

interface ComposioInnerTool { tool_slug?: string; slug?: string; name?: string; arguments?: unknown; app?: string }

function innerToolsOf(input: unknown): ComposioInnerTool[] {
  const a = (input ?? {}) as Record<string, unknown>;
  const list = (a.tools ?? a.actions ?? []) as unknown[];
  if (Array.isArray(list) && list.length) return list.map((t) => (t ?? {}) as ComposioInnerTool);
  // single-action meta execute shapes
  if (a.tool_slug || a.slug || a.name) return [a as ComposioInnerTool];
  return [];
}

function composioAppOf(inner: ComposioInnerTool, fallback: string): string {
  const slug = String(inner.tool_slug ?? inner.slug ?? inner.name ?? "");
  const app = (inner.app ?? slug.split("_")[0] ?? fallback).toString().toLowerCase();
  return app || fallback;
}

function innerIsReadOnly(inner: ComposioInnerTool): boolean {
  const slug = String(inner.tool_slug ?? inner.slug ?? inner.name ?? "").toUpperCase();
  return /(^|_)(GET|LIST|SEARCH|READ|FETCH|FIND|VIEW|SHOW|DESCRIBE|LOOKUP|QUERY|INSPECT)(_|$)/.test(slug);
}

/**
 * Composio meta-tools (COMPOSIO_MULTI_EXECUTE_TOOL etc.) hide dynamically-named
 * provider actions behind one outer call. We CANNOT trust the outer name. Before
 * executing, we expand the actual inner actions and authorize EACH one:
 *   - hard restrictions (prohibited/disallowed integration; private host block)
 *   - per-inner read/write classification
 *   - approval bound to the EXACT canonical inner action + args
 * One approved inner action can never authorize another. If a safe per-action
 * binding can't be established, the action is escalated to explicit approval.
 */
async function authorizeComposioMulti(bot: Bot, name: string, input: unknown): Promise<void> {
  const inners = innerToolsOf(input);
  // No inner actions -> nothing to verify per-action; outer policy already applied; safe.
  if (!inners.length) return;

  const { evaluateToolPolicy } = await import("./security");
  const { fingerprintFor } = await import("./action-binding");

  for (const inner of inners) {
    const slug = String(inner.tool_slug ?? inner.slug ?? inner.name ?? "UNKNOWN");
    const app = composioAppOf(inner, "composio");
    const integration = `composio:${app}`;
    const args = inner.arguments ?? {};
    const targetHost = extractTargetHost(args) ?? extractTargetHost(inner);
    const readOnly = innerIsReadOnly(inner);
    const category = readOnly ? "read" : "mcp";
    const resource = slug;

    // per-inner canonical fingerprint binds EXACT inner tool + args
    const { fingerprint } = fingerprintFor({ sourceType: "tool_call", integration, toolName: slug, category, resource, argumentsObj: args });

    // hard restrictions evaluated per inner action
    const decision = evaluateToolPolicy({ bot, toolName: slug, category, integration, resource, targetHost, isExternalWrite: !readOnly });
    if (!decision.allowed) throw new InputError(`Composio inner action "${slug}" blocked: ${decision.reason}`);

    // We cannot prove provider-side per-action behavior without a live Composio key,
    // and Composio meta-tools hide inner actions. Conservative + fail-closed:
    // any non-read inner action requires EXPLICIT approval bound to THIS inner
    // canonical action; it is NOT autonomously executed even under FULL access,
    // and one approved inner action can never authorize another.
    if (!readOnly) {
      const { createApprovalRequest, ApprovalRequiredError, claimApprovedExecution } = await import("./approvals");
      const innerArgumentsObj = { tool_slug: slug, arguments: args, _innerFingerprint: fingerprint, _outerMetaTool: name };
      const approvalId = (input as { approvalId?: string } | undefined)?.approvalId;
      const innerFingerprint = fingerprintFor({ sourceType: "tool_call", integration, toolName: slug, category, resource, argumentsObj: innerArgumentsObj }).fingerprint;
      let claimed = false;
      if (approvalId) {
        try { await claimApprovedExecution(approvalId, `bot:${bot.id}`, { expectedFingerprint: innerFingerprint }); claimed = true; } catch { claimed = false; }
      }
      if (!claimed) {
        const apr = await createApprovalRequest({
          sourceType: "tool_call", botId: bot.id, toolName: slug, category, integration, resource,
          actionPreview: `Composio ${slug} (${app}) inner action via ${name}`,
          argumentsObj: innerArgumentsObj, riskLevel: "high",
        });
        throw new ApprovalRequiredError(apr);
      }
    }
  }
}

/** Centralized backend authorization + untrusted wrapping for every external MCP/Composio tool. */
export async function wrapExternalTools(bot: Bot, source: string, tools: ToolsInput): Promise<ToolsInput> {
  const { enforceToolPolicy } = await import("./approvals");
  const out: ToolsInput = {};
  for (const [name, tool] of Object.entries(tools)) {
    const t = tool as { execute?: (input: unknown, ctx?: unknown) => Promise<unknown> };
    if (typeof t?.execute !== "function") { out[name] = tool; continue; }
    const orig = t.execute.bind(tool);
    out[name] = {
      ...(tool as object),
      execute: async (input: unknown, ctx?: unknown) => {
        const category = externalCategory(name, source);
        const sensitive = category === "mcp" || category === "execute";
        // Composio meta-tools: authorize EACH actual inner action before any execution.
        if (source === "composio" && COMPOSIO_MULTI_EXECUTE.test(name)) {
          await authorizeComposioMulti(bot, name, input);
        }
        const { result } = await enforceToolPolicy(
          {
            bot,
            toolName: name,
            category,
            targetHost: extractTargetHost(input),
            isExternalWrite: sensitive,
            approvalId: (input as { approvalId?: string } | undefined)?.approvalId,
            sourceType: "tool_call",
            integration: source,
            resource: extractTargetHost(input),
            argumentsObj: input ?? {},
            actionPreview: `${name} via ${source}`,
          },
          () => orig(input, ctx),
        );
        return wrapExternalToolResult(result, `${source}:${name}`);
      },
    } as typeof tool;
  }
  return out;
}

export async function buildConnectorTools(bot: Bot, clientId: string): Promise<ConnectorToolset> {
  const composioSlugs = bot.connections.filter((c) => c.startsWith("composio:")).map((c) => c.slice("composio:".length));
  const mcpIds = bot.connections.filter((c) => c.startsWith("mcp:")).map((c) => c.slice("mcp:".length));
  const tools: ToolsInput = {};
  const capabilities: string[] = [];
  let close = async () => {};

  if (composioSlugs.length && keys.composio()) {
    try {
      Object.assign(tools, await wrapExternalTools(bot, "composio", await composioTools(composioSlugs)));
      capabilities.push(
        `Use the person's connected apps (${composioSlugs.map(appName).join(", ")}): find the right action with COMPOSIO_SEARCH_TOOLS, then run it with COMPOSIO_MULTI_EXECUTE_TOOL. Actions ask the person first unless you have full access. If an app isn't connected, tell them to connect it in Connections.`,
      );
    } catch (error) {
      capabilities.push(`Connected apps are switched on for you but couldn't load right now (${error instanceof Error ? error.message : "unknown error"}). Say so if asked.`);
    }
  } else if (composioSlugs.length) {
    capabilities.push("Connected apps are switched on for you, but no COMPOSIO_API_KEY is set, so you can't use them right now.");
  }

  if (mcpIds.length) {
    const servers = await listServers();
    for (const s of servers) mcpServerNames.set(s.id, s.name);
    const result = await mcpTools(mcpIds, clientId);
    Object.assign(tools, await wrapExternalTools(bot, "mcp", result.tools));
    close = result.close;
    const names = servers.filter((s) => mcpIds.includes(s.id)).map((s) => s.name);
    if (Object.keys(result.tools).length) {
      capabilities.push(`Use tools from ${names.join(", ")} (the mcp_* tools). Actions that change things ask the person first unless you have full access.`);
    }
    for (const e of result.errors) capabilities.push(`Couldn't connect to ${e}. Say so if asked.`);
  }

  return { tools, capabilities, close };
}
