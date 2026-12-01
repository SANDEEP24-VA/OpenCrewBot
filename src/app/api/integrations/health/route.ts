import { connection } from "next/server";
import type { IntegrationHealth } from "@/lib/shared/types";
import { keys } from "@/lib/server/config";
import { handle } from "@/lib/server/http";
import { inspectGithubRepo } from "@/lib/server/integrations/github";
import { fetchWebIntel } from "@/lib/server/integrations/web-intel";
import { listServers, testServer } from "@/lib/server/mcp-servers";

export async function GET(request: Request) {
  try {
    await connection();
  } catch (err) {
    if (!(err instanceof Error && err.message.includes("outside a request scope"))) throw err;
  }
  return handle(async () => {
    const probe = new URL(request.url).searchParams.get("probe") === "1";
    const now = new Date().toISOString();
    const integrations: IntegrationHealth[] = [];

    // 1. GitHub REST Integration
    let ghOk = false;
    let ghDetails = keys.github() ? "GITHUB_TOKEN configured." : "Public REST API mode (read-only public repos without token).";
    if (probe) {
      try {
        const repo = await inspectGithubRepo("Studio1-OSS/OpenCrewBot");
        ghOk = true;
        ghDetails = `Live verified (${repo.fullName} · ${repo.stars} stars · ${repo.treePaths.length} files sampled).`;
      } catch (err) {
        ghDetails = `Probe failed: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
    integrations.push({
      id: "github",
      name: "GitHub Repository Inspector & Actions",
      kind: "github",
      configured: true,
      liveVerified: ghOk,
      mode: ghOk ? "LIVE_VERIFIED" : "PUBLIC_LIVE",
      details: ghDetails,
      lastCheckedAt: probe ? now : undefined,
    });

    // 2. Live Web Intelligence
    let webOk = false;
    let webDetails = "SSRF-protected live HTTP/HTML fetcher ready for public URLs.";
    if (probe) {
      try {
        const intel = await fetchWebIntel("https://www.meetuniversity.com/", 8000);
        webOk = intel.status >= 200 && intel.status < 400;
        webDetails = `Live verified (${intel.finalUrl} -> HTTP ${intel.status}, title: "${intel.title.slice(0, 60)}").`;
      } catch (err) {
        webDetails = `Probe failed: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
    integrations.push({
      id: "web_intel",
      name: "Web Intelligence Fetcher (SSRF-Guarded)",
      kind: "web_intel",
      configured: true,
      liveVerified: webOk,
      mode: "PUBLIC_LIVE",
      details: webDetails,
      lastCheckedAt: probe ? now : undefined,
    });

    // 3. MCP Servers (including DeepWiki / custom servers)
    const servers = await listServers();
    let mcpOk = false;
    let mcpDetails = servers.length ? `${servers.length} configured MCP server(s).` : "No custom MCP servers added yet (DeepWiki public MCP available).";
    if (probe && servers.length > 0) {
      try {
        const res = await testServer(servers[0].id);
        mcpOk = res.tools > 0;
        mcpDetails = `Live verified "${servers[0].name}" (${res.tools} tools).`;
      } catch (err) {
        mcpDetails = `MCP probe error: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
    integrations.push({
      id: "mcp",
      name: "MCP Servers (@mastra/mcp)",
      kind: "mcp",
      configured: servers.length > 0,
      liveVerified: mcpOk,
      mode: mcpOk ? "LIVE_VERIFIED" : servers.length ? "ERROR" : "UNCONFIGURED",
      details: mcpDetails,
      lastCheckedAt: probe ? now : undefined,
    });

    // 4. Env-gated integrations (honestly marked unconfigured when keys absent)
    integrations.push(
      {
        id: "tavily",
        name: "Tavily Web Search",
        kind: "tavily",
        configured: keys.tavily(),
        liveVerified: false,
        mode: keys.tavily() ? "CONFIGURED_NOT_VERIFIED" : "UNCONFIGURED",
        details: keys.tavily() ? "TAVILY_API_KEY configured." : "Not live-verified: set TAVILY_API_KEY in .env.",
      },
      {
        id: "composio",
        name: "Composio (Slack, Gmail, Notion, GitHub OAuth)",
        kind: "composio",
        configured: keys.composio(),
        liveVerified: false,
        mode: keys.composio() ? "CONFIGURED_NOT_VERIFIED" : "UNCONFIGURED",
        details: keys.composio() ? "COMPOSIO_API_KEY configured." : "Not live-verified: set COMPOSIO_API_KEY in .env for OAuth apps.",
      },
      {
        id: "browserbase",
        name: "Browserbase Cloud Browser",
        kind: "browserbase",
        configured: keys.browserbase(),
        liveVerified: false,
        mode: keys.browserbase() ? "CONFIGURED_NOT_VERIFIED" : "UNCONFIGURED",
        details: keys.browserbase() ? "BROWSERBASE_API_KEY configured." : "Not live-verified: set BROWSERBASE_API_KEY in .env.",
      },
      {
        id: "jev",
        name: "Jev Decision Router (TypeSafe)",
        kind: "jev",
        configured: keys.jev(),
        liveVerified: false,
        mode: keys.jev() ? "CONFIGURED_NOT_VERIFIED" : "UNCONFIGURED",
        details: keys.jev() ? "TYPESAFE_API_KEY configured." : "Not live-verified: set TYPESAFE_API_KEY in .env.",
      },
    );

    return { integrations };
  });
}
