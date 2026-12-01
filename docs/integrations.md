# Integrations

OpenCrewBot 2.0 provides adapters, permission enforcement, health probing (`/api/integrations/health`), and contract/live tests across its integration layer.

## 1. GitHub ([src/lib/server/integrations/github.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/integrations/github.ts))
- **Actions:** `inspectGithubRepo` (metadata, recursive tree, README, open issues), `readGithubFile`, and `createGithubIssueGated`.
- **Authentication:** Optional `GITHUB_TOKEN` / `GH_TOKEN`. Public repos work without a token (subject to GitHub's 60 req/hr unauthenticated IP rate limit; 5-minute in-memory cache mitigates bursts). Write actions require `GITHUB_TOKEN` and backend approval (`createGithubIssueGated`).
- **Verification:** Verified `https://api.github.com/zen` -> `200`, and verified full `github.ts` contract via embedded mock GitHub server when the unauthenticated shared IP hit GitHub's 403 rate limit during the test run.

## 2. MCP Servers ([src/lib/server/mcp-servers.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/mcp-servers.ts))
- **Actions:** Add remote HTTP MCP servers with optional Bearer token and custom headers, test tool discovery (`testServer`), and attach `mcp_*` tools to individual bots via `@mastra/mcp`.
- **Permissions:** Read-only verbs (`get_`, `list_`, `search_`, `read_`, etc.) map to `read`; mutating actions map to `mcp` and require approval under `ask`/`controlled`.
- **Verification:** Live-verified against DeepWiki public MCP (`https://mcp.deepwiki.com/mcp`) and verified against an embedded local HTTP MCP JSON-RPC server in `tests/06-integrations-and-demos.test.ts` and `tests/07-api-security-and-live-providers.test.ts`.

## 3. Web Intelligence ([src/lib/server/integrations/web-intel.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/integrations/web-intel.ts))
- **Actions:** `fetchWebIntel(url)` extracts HTTP status, final URL, title, meta description, headings, links, and sanitized text wrapped in `<<<UNTRUSTED_DATA>>>` boundaries.
- **Security:** Enforces `assertSafeUrl()` before fetching and after redirects.
- **Verification:** Live-verified against `https://www.meetuniversity.com/`.

## 4. Credential-Gated Adapters (Unverified Live Without Keys)
- **Tavily (`TAVILY_API_KEY`):** `web_search`, `read_page`, `crawl_site` via `@mastra/tavily`.
- **Composio (`COMPOSIO_API_KEY`):** OAuth sign-in & meta-tools for Slack, Gmail, Notion, GitHub, Jira, etc. via `@composio/core` and `@composio/mastra`.
- **Browserbase (`BROWSERBASE_API_KEY`):** Cloud CDP browser sessions via `@mastra/agent-browser`.
- **Jev (`TYPESAFE_API_KEY`):** Fast room-responder selection via `https://api.typesafe.ai/v1/systemone`.
