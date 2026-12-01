# Live vs. Mocked / Local Capabilities

OpenCrewBot 2.0 strictly distinguishes genuinely live integrations from local execution, deterministic fallbacks, and credential-gated adapters.

| Capability | Status in This Verification Environment | Notes |
| --- | --- | --- |
| **SQLite Persistence, Migrations & Durable Engine** | **Genuine Local Execution** | Real `@libsql/client` SQLite WAL database, atomic lease claims, crash recovery, and audit logs. |
| **Web Intelligence (`web-intel.ts`)** | **Live Verified** | Tested live HTTP fetch & HTML parsing against `https://www.meetuniversity.com/`. |
| **DeepWiki MCP Server (`@mastra/mcp`)** | **Live Verified** | Tested live against `https://mcp.deepwiki.com/mcp` (real MCP tool discovery) + local HTTP MCP JSON-RPC server. |
| **Local LLM Inference (`ollama`)** | **Live Verified** | Tested live against local Ollama (`127.0.0.1:11434`) with real token & latency logging in `model_usage_logs`. |
| **CSV & Binary `.xlsx` Analytics (`spreadsheet.ts`)** | **Genuine Local Execution** | Real CSV parser and PKZIP + `zlib` XML `.xlsx` parser computing actual funnel & revenue metrics. |
| **Approval Enforcement & Security Guards** | **Genuine Local Execution** | Verified atomic TOCTOU claim, `0` side effects on rejection, SSRF IP/DNS checks, and `src/proxy.ts` host/origin guards. |
| **GitHub REST Integration (`github.ts`)** | **Public Live + Contract Fallback** | `https://api.github.com/zen` returned HTTP 200; `/repos/Studio1-OSS/OpenCrewBot` hit GitHub's 60 req/hr unauthenticated IP rate limit (403) during the test suite, so full repo tree/file parsing was also verified against a local GitHub REST contract server. Set `GITHUB_TOKEN` for 5,000 req/hr + write operations. |
| **Cloud LLMs (Nebius Token Factory / OpenAI-Compat)** | **Mocked Default (Adapter Implemented)** | `NEBIUS_API_KEY` and `OPENAI_API_KEY` are unset, so cloud model synthesis defaults to deterministic mock/evidence synthesis unless `OPENCREWBOT_USE_OLLAMA=true` or an `ollama/*` model is selected. |
| **Tavily Search (`TAVILY_API_KEY`)** | **Unverified Live (Adapter Implemented)** | Key unset; falls back to direct `web_intel_fetch`. |
| **Composio OAuth Apps (`COMPOSIO_API_KEY`)** | **Unverified Live (Adapter Implemented)** | Key unset; Slack/Gmail/Notion OAuth requires `COMPOSIO_API_KEY`. |
| **Browserbase Cloud Browser (`BROWSERBASE_API_KEY`)** | **Unverified Live (Adapter Implemented)** | Key unset; `@mastra/agent-browser` + CDP session manager implemented. |
| **Jev Room Router (`TYPESAFE_API_KEY`)** | **Unverified Live (Fallback Verified)** | Key unset; Auto rooms deterministically fall back to room lead (`Atlas`). |

## Hardening addendum
- **Next.js `16.4.6`** (patched); `pnpm audit` + `--prod` = 0/0/0/0/0 (see `docs/submission/reports/DEPENDENCY_SECURITY_REPORT.md`).
- **Approvals:** `executeWithApprovalGate` + `claimApprovedExecution` + `action_fingerprint` SHA-256 + `approvals.action_fingerprint` (migration v5); `docs/security-and-approvals.md`.
- **MCP/Composio outputs:** external results `<<<UNTRUSTED_DATA>>>` (`wrapExternalToolResult`, `src/lib/server/connectors.ts`).
- **At-least-once base + effectively-once for supported side effects; NOT universal exactly-once;** `operation_idempotency` v6+v7 + `effectively-once.ts` + `runOperationOnce`; OUTCOME_UNKNOWN + reconciliation; cancellation-safe.
- **Centralized Controlled Access gateway** `tool-gateway.ts`; not blanket-`ask`; persisted budgets; hard restrictions; see `docs/security-and-approvals.md`.
