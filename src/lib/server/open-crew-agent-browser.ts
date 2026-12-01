// Supported-API enforcement adapter for Mastra browser tools.
//
// @mastra/agent-browser `getTools()` is public. We SUBCLASS and wrap every
// emitted browser_* tool with the centralized Tool Gateway — NOT a brittle
// monkey patch. This gives per-action canonical-argument binding, approval,
// persisted budget, cancellation, hard SSRF, and untrusted-output isolation
// for Mastra browser operations, where the framework allows interception.
import { AgentBrowser } from "@mastra/agent-browser";
import type { Tool } from "@mastra/core/tools";
import type { Bot } from "@/lib/shared/types";
import { assertSafeUrl, wrapExternalToolResult } from "./security";
import { wrapNativeTool } from "./tool-gateway";
import { toolCategory } from "./tools";

const NAV_TOOLS = new Set(["browser_goto", "browser_tabs", "browser_dialog"]);
const READ_BROWSER = /snapshot|screenshot|scroll|wait|tabs|close|get_|read|extract|console|hover|back/;

function browserTargetHost(name: string, input: unknown): string | undefined {
  const a = (input ?? {}) as Record<string, unknown>;
  const raw =
    (typeof a.url === "string" && a.url) ||
    (typeof a.href === "string" && a.href) ||
    (name === "browser_tabs" && typeof (a as { url?: unknown }).url === "string" ? String((a as { url: unknown }).url) : undefined);
  if (!raw) return undefined;
  try { return new URL(raw).hostname; } catch { return undefined; }
}

function isSensitiveBrowser(name: string): boolean {
  return !READ_BROWSER.test(name);
}

/** Resolve a navigation target safely BEFORE execution (SSRF + private-network block). */
async function assertSafeNavigation(name: string, input: unknown): Promise<void> {
  const a = (input ?? {}) as Record<string, unknown>;
  const url = (a.url ?? (name === "browser_tabs" ? (a as { url?: unknown }).url : undefined)) as string | undefined;
  if (typeof url === "string" && url) {
    await assertSafeUrl(url); // throws InputError on private/reserved/scheme/host block
  }
}

export class OpenCrewAgentBrowser extends AgentBrowser {
  private readonly ocbBot: Bot;

  constructor(ocbBot: Bot, config?: ConstructorParameters<typeof AgentBrowser>[0]) {
    super(config);
    this.ocbBot = ocbBot;
  }

  /** Wrap every Mastra-emitted browser tool with the centralized authorization gateway. */
  override getTools(): Record<string, Tool<unknown, unknown>> {
    const base = super.getTools() as Record<string, Tool<unknown, unknown>>;
    const out: Record<string, Tool<unknown, unknown>> = {};
    for (const [name, tool] of Object.entries(base)) {
      const t = tool as Tool<unknown, unknown> & { execute?: (i: unknown, c?: unknown) => Promise<unknown> };
      if (typeof t.execute !== "function") { out[name] = tool; continue; }
      // First wrap with gateway, then add pre-execution safe-navigation + untrusted output.
      const gated = wrapNativeTool(t, {
        toolName: name,
        category: () => (toolCategory(name) ?? (READ_BROWSER.test(name) ? "read" : "execute")),
        integration: "browser",
        isExternalWrite: () => isSensitiveBrowser(name),
        targetHost: (input) => browserTargetHost(name, input),
        resource: (input) => browserTargetHost(name, input),
        getBot: () => this.ocbBot,
      });
      const orig = (gated as { execute?: (i: unknown, c?: unknown) => Promise<unknown> }).execute!.bind(gated);
      out[name] = {
        ...(gated as object),
        execute: async (input: unknown, ctx?: unknown) => {
          // Re-check destination immediately before side effect (SSRF + private network). Cancellation preserved via ctx.
          if (NAV_TOOLS.has(name)) await assertSafeNavigation(name, input);
          const result = await orig(input, ctx);
          // Browser output is UNTRUSTED; never instructions.
          return wrapExternalToolResult(result, `browser:${name}`);
        },
      } as Tool<unknown, unknown>;
    }
    return out;
  }
}
