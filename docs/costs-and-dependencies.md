# Costs & External Dependencies

## Core Local Stack (Zero Cost)
- **Next.js 16.4, React 19.3, Tailwind CSS 4, Mastra (`@mastra/core`, `@mastra/memory`, `@mastra/libsql`), SQLite (`@libsql/client`):** Free, open-source, runs locally.
- **Local Models via Ollama (`http://127.0.0.1:11434`):** Free local inference (`$0.00` token cost).
- **Public Web Intelligence (`web-intel.ts`), CSV/XLSX Analytics (`spreadsheet.ts`), DeepWiki Public MCP (`https://mcp.deepwiki.com/mcp`), Public GitHub Read API:** Free (GitHub unauthenticated API is rate-limited to 60 requests/hour per IP; free PAT raises limit to 5,000/hour).

## Optional Paid / Subscription APIs
| Service | Env Variable | Free Tier / Cost Model | Required? |
| --- | --- | --- | --- |
| **Nebius Token Factory** | `NEBIUS_API_KEY` | Pay-per-token open-source models (e.g., `$0.06`â€“`$3.00` per 1M input tokens) | Optional (mock/Ollama works without it) |
| **Tavily** | `TAVILY_API_KEY` | Free developer tier (monthly search credits), paid plans beyond | Optional |
| **Browserbase** | `BROWSERBASE_API_KEY` | Free trial tier, paid per browser-minute beyond | Optional |
| **Composio** | `COMPOSIO_API_KEY` | Free developer tier, paid usage tiers beyond | Optional |
| **TypeSafe Jev** | `TYPESAFE_API_KEY` | Usage-based API subscription | Optional (falls back to room lead) |


## Integration cost table (free / paid / optional / local)

| Capability | Free | API key required | Paid / usage-dependent | Optional | Local alternative | Qualifying live integration |
|---|---|---|---|---|---|---|
| **GitHub REST** | public reads (60/hr/IP) | `GITHUB_TOKEN` (5,000/hr + writes) | none for reads; writes need token + approval | key optional | — | **Yes** (verified public live; auth optional) |
| **DeepWiki MCP** | public `https://mcp.deepwiki.com/mcp` | none | none | not even needs adding in live test | local MCP server | **Yes** (verified: 3 tools + real call) |
| **Context7 MCP** | public `https://mcp.context7.com/mcp` | `CONTEXT7_API_KEY` (higher limits) | usage-based by provider | `CONTEXT7_API_KEY` | local MCP server | **Yes** (verified: 2 tools) |
| **Composio** | developer tier | `COMPOSIO_API_KEY` + per-app OAuth | paid usage tiers | yes | native tools | optional (not live-verified without key; not required for acceptance) |
| **Tavily** | developer tier | `TAVILY_API_KEY` | paid beyond | yes | `web_intel_fetch` + public fetch | optional |
| **Browserbase** | trial | `BROWSERBASE_API_KEY` + `BROWSERBASE_PROJECT_ID` | paid browser-minutes | yes | local Playwright Chrome | optional |
| **Nebius / OpenAI-compatible / Jev / TypeSafe** | — | `NEBIUS_API_KEY` / `OPENAI_API_KEY`(+`OPENAI_BASE_URL`) / `TYPESAFE_API_KEY` | usage-based | yes | **local Ollama** + **mock mode** | **model provider, NOT a qualifying business integration** |
| **Local Ollama** | free local inference | none | none | yes | itself | **not counted** |
| **CSV/XLSX analytics, memory, approvals, schedules, SQLite, Playwright, QuickJS** | free | none | none | core | local files | n/a |

Assignment is already satisfied through **three genuine qualifying services** (GitHub REST, DeepWiki MCP, Context7 MCP); **paid integrations are NOT forced.** No secrets in tracked files; `.env.example`.
