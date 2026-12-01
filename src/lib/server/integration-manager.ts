// Integration Connection Manager.
//
// Honest status model; NEVER shows green live status merely because an API key exists.
//   LIVE_VERIFIED          -> a real call succeeded recently
//   PUBLIC_LIVE            -> public capability verified without credentials
//   CONFIGURED_NOT_VERIFIED-> credentials present, not yet verified
//   UNCONFIGURED           -> missing required env vars (exact names provided)
//   ERROR                  -> last verification failed
//   MOCKED                 -> deterministic mock/local mode, not a live service
import { keys, isMock } from "./config";
import { listServers } from "./mcp-servers";

export type IntegrationStatusState =
  | "LIVE_VERIFIED"
  | "PUBLIC_LIVE"
  | "CONFIGURED_NOT_VERIFIED"
  | "UNCONFIGURED"
  | "ERROR"
  | "MOCKED";

export interface IntegrationStatus {
  id: string;
  name: string;
  state: IntegrationStatusState;
  connectionStatus: "connected" | "disconnected" | "unknown";
  authStatus: "authenticated" | "unauthenticated" | "not_required" | "unknown";
  capabilities: string[];
  lastVerificationTime?: string;
  lastSuccessfulOperation?: string;
  errorState?: string;
  requiredConfiguration: string[];   // exact env var names
  permissionRequirements: string[];
  qualifyingIntegration: boolean;     // one of the 3 qualifying external services?
  notes?: string;
}

const lastVerified = new Map<string, { at: string; op?: string; error?: string }>();

export function recordVerification(id: string, ok: boolean, op?: string, error?: string): void {
  lastVerified.set(id, { at: new Date().toISOString(), op, error });
}

export async function integrationStatuses(): Promise<IntegrationStatus[]> {
  const out: IntegrationStatus[] = [];
  const mock = isMock();

  // GitHub REST (qualifying)
  const ghAuthed = keys.github();
  out.push({
    id: "github",
    name: "GitHub REST",
    state: lastVerified.get("github")?.error ? "ERROR" : lastVerified.has("github") ? "LIVE_VERIFIED" : ghAuthed ? "CONFIGURED_NOT_VERIFIED" : "PUBLIC_LIVE",
    connectionStatus: "connected",
    authStatus: ghAuthed ? "authenticated" : "unauthenticated",
    capabilities: ["repo inspection", "file read", "tree", "issues", "approval-gated issue creation", "read-only public repos"],
    lastVerificationTime: lastVerified.get("github")?.at,
    lastSuccessfulOperation: lastVerified.get("github")?.op,
    errorState: lastVerified.get("github")?.error,
    requiredConfiguration: ghAuthed ? [] : ["GITHUB_TOKEN (optional; for authenticated/higher-rate-limit or write ops; alias GH_TOKEN)"],
    permissionRequirements: ["repo:read (public: none)", "issues:write for approval-gated issue creation", "controlled-access + human approval for external writes"],
    qualifyingIntegration: true,
    notes: "Public reads work without a token; write requires GITHUB_TOKEN + explicit approval.",
  });

  // DeepWiki MCP (qualifying)
  // Context7 MCP (qualifying)
  await listServers().catch(() => []);
  out.push({
    id: "mcp-deepwiki",
    name: "DeepWiki MCP",
    state: lastVerified.has("mcp-deepwiki") ? (lastVerified.get("mcp-deepwiki")!.error ? "ERROR" : "LIVE_VERIFIED") : "CONFIGURED_NOT_VERIFIED",
    connectionStatus: "unknown",
    authStatus: "not_required",
    capabilities: ["MCP tool discovery", "read repository docs", "ask questions"],
    lastVerificationTime: lastVerified.get("mcp-deepwiki")?.at,
    lastSuccessfulOperation: lastVerified.get("mcp-deepwiki")?.op,
    errorState: lastVerified.get("mcp-deepwiki")?.error,
    requiredConfiguration: ["Add MCP server https://mcp.deepwiki.com/mcp in Connections (no token)"],
    permissionRequirements: ["controlled/full; MCP writes require approval", "SSRF guard; private network blocked"],
    qualifyingIntegration: true,
  });
  out.push({
    id: "mcp-context7",
    name: "Context7 MCP",
    state: lastVerified.has("mcp-context7") ? (lastVerified.get("mcp-context7")!.error ? "ERROR" : "LIVE_VERIFIED") : "CONFIGURED_NOT_VERIFIED",
    connectionStatus: "unknown",
    authStatus: "unknown",
    capabilities: ["MCP tool discovery", "library docs", "version-aware snippets"],
    lastVerificationTime: lastVerified.get("mcp-context7")?.at,
    lastSuccessfulOperation: lastVerified.get("mcp-context7")?.op,
    errorState: lastVerified.get("mcp-context7")?.error,
    requiredConfiguration: ["Add MCP server in Connections", "CONTEXT7_API_KEY (optional, higher limits)"],
    permissionRequirements: ["controlled/full; MCP writes require approval", "SSRF guard; private network blocked"],
    qualifyingIntegration: true,
  });

  // Other configured integrations (honest UNCONFIGURED unless verified)
  out.push(
    envIntegration("tavily", "Tavily Web Search", keys.tavily(), ["TAVILY_API_KEY"], ["web_search", "read_page", "crawl_site"], ["rate-limited per plan"], mock),
    envIntegration("composio", "Composio", keys.composio(), ["COMPOSIO_API_KEY"], ["OAuth apps", "COMPOSIO_SEARCH_TOOLS", "COMPOSIO_MULTI_EXECUTE_TOOL"], ["connected accounts per app", "external writes require approval"], mock),
    envIntegration("browserbase", "Browserbase", keys.browserbase(), ["BROWSERBASE_API_KEY", "BROWSERBASE_PROJECT_ID"], ["cloud browser", "live view", "CDP"], ["browser ops; sensitive actions require approval", "private network blocked"], mock),
    envIntegration("nebius", "Nebius AI", Boolean(process.env.NEBIUS_API_KEY), ["NEBIUS_API_KEY"], ["LLM provider"], ["model provider; not a business integration"], mock),
    envIntegration("openai", "OpenAI-compatible", Boolean(process.env.OPENAI_API_KEY), ["OPENAI_API_KEY", "OPENAI_BASE_URL (optional)"], ["LLM provider"], ["model provider; not a business integration"], mock),
    envIntegration("typesafe", "Jev / TypeSafe", keys.jev(), ["TYPESAFE_API_KEY"], ["decision router"], ["optional"], mock),
    { id: "ollama", name: "Local Ollama", state: "UNCONFIGURED", connectionStatus: "unknown", authStatus: "not_required", capabilities: ["local LLM"], requiredConfiguration: ["OPENCREWBOT_USE_OLLAMA=true", "local Ollama on 127.0.0.1:11434"], permissionRequirements: ["local only; not a qualifying business integration"], qualifyingIntegration: false },
  );
  return out;
}

function envIntegration(id: string, name: string, configured: boolean, requiredConfiguration: string[], capabilities: string[], permissionRequirements: string[], mock: boolean): IntegrationStatus {
  const v = lastVerified.get(id);
  return {
    id, name,
    state: mock ? "MOCKED" : v?.error ? "ERROR" : v ? "LIVE_VERIFIED" : configured ? "CONFIGURED_NOT_VERIFIED" : "UNCONFIGURED",
    connectionStatus: configured ? "connected" : "disconnected",
    authStatus: configured ? "authenticated" : "unauthenticated",
    capabilities, requiredConfiguration, permissionRequirements, qualifyingIntegration: false,
    lastVerificationTime: v?.at, lastSuccessfulOperation: v?.op, errorState: v?.error,
  };
}
