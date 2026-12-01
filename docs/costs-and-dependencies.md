# Costs & External Dependencies

## Core Local Stack (Zero Cost)
- **Next.js 16.4, React 19.3, Tailwind CSS 4, Mastra (`@mastra/core`, `@mastra/memory`, `@mastra/libsql`), SQLite (`@libsql/client`):** Free, open-source, runs locally.
- **Local Models via Ollama (`http://127.0.0.1:11434`):** Free local inference (`$0.00` token cost).
- **Public Web Intelligence (`web-intel.ts`), CSV/XLSX Analytics (`spreadsheet.ts`), DeepWiki Public MCP (`https://mcp.deepwiki.com/mcp`), Public GitHub Read API:** Free (GitHub unauthenticated API is rate-limited to 60 requests/hour per IP; free PAT raises limit to 5,000/hour).

## Optional Paid / Subscription APIs
| Service | Env Variable | Free Tier / Cost Model | Required? |
| --- | --- | --- | --- |
| **Nebius Token Factory** | `NEBIUS_API_KEY` | Pay-per-token open-source models (e.g., `$0.06`–`$3.00` per 1M input tokens) | Optional (mock/Ollama works without it) |
| **Tavily** | `TAVILY_API_KEY` | Free developer tier (monthly search credits), paid plans beyond | Optional |
| **Browserbase** | `BROWSERBASE_API_KEY` | Free trial tier, paid per browser-minute beyond | Optional |
| **Composio** | `COMPOSIO_API_KEY` | Free developer tier, paid usage tiers beyond | Optional |
| **TypeSafe Jev** | `TYPESAFE_API_KEY` | Usage-based API subscription | Optional (falls back to room lead) |
