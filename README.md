<div align="center">

<img src="docs/logo.svg" alt="OpenCrewBot mascot" width="96" height="96">

# OpenCrewBot 2.0

### Your own autonomous AI workforce, in one local-first app.

**Built on Next.js 16, Mastra `AgentController`, SQLite durable execution, multi-provider open models, and real tools.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Built by Studio1 team](https://img.shields.io/badge/built%20by-Studio1%20team-ff6b1a)](https://studio1hq.com)
![Next.js 16](https://img.shields.io/badge/Next.js-16.4-000000?logo=nextdotjs&logoColor=white)
![Mastra](https://img.shields.io/badge/harness-Mastra-6d28d9)

</div>

---

## Overview

OpenCrewBot 2.0 transforms the original OpenCrewBot chat workspace into an autonomous AI operating system. Submit one complex business objective and **Atlas (Chief of Staff)** decomposes it into a validated dependency-aware task DAG, runs independent tasks concurrently, enforces sequential dependencies, coordinates specialized agents via a structured delegation protocol, guards external writes behind human approvals, persists scoped memory with provenance, and consolidates evidence-backed deliverables.

## Key Capabilities

- **Chief of Staff & Durable Execution Engine ([planner.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/planner.ts), [execution-engine.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/execution-engine.ts)):** Zod-validated DAG decomposition, cycle/bot integrity checks, bounded repair, SQLite WAL state machine (`PENDING`, `BLOCKED`, `READY`, `RUNNING`, `WAITING_FOR_APPROVAL`, `SUCCEEDED`, `FAILED`, `CANCELLED`), atomic lease claiming, bounded parallelism, retries with backoff, timeouts, failure propagation, mid-flight instruction injection, and crash/restart recovery.
- **9 Specialized Agents + Dynamic Agent Factory ([service.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/service.ts), [agent-factory.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/agent-factory.ts)):** `Atlas` (Chief of Staff), `Scout` (Market Research), `Vega` (Competitor Intelligence), `Quill` (Marketing Strategist), `Ledger` (Financial Analyst), `Prism` (Data Analyst), `Forge` (Software Engineer / Code Reviewer), `Ops` (Business Operations), and `Nova` (Lead Generation), plus natural-language agent creation with Zod validation and dependency-safe deletion.
- **4 Collaboration Rooms & Structured Delegation ([rooms.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/rooms.ts), [collaboration.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/collaboration.ts)):** `Executive War Room`, `Market & Growth Studio`, `Engineering & GitHub Lab`, `Analytics & Operations Hub`, `/plan` room orchestration, and depth/cycle/duplicate-guarded agent-to-agent delegation.
- **Advanced Persistent Memory ([memory-files.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/memory-files.ts)):** Individual (`MEMORY.md`), shared room, and shared project memory with SQLite provenance (`memory_records`), secret redaction, conflict superseding, and authoritative user-edit overrides.
- **8 Reusable Skills ([skills.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/skills.ts)):** `market-research`, `competitor-analysis`, `financial-modelling`, `presentation-creation`, `email-drafting`, `code-review`, `data-analysis`, and `lead-generation` with dynamic discovery.
- **3-Tier Security & TOCTOU-Safe Approval Centre ([security.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/security.ts), [approvals.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/approvals.ts)):** Backend-enforced `ask`, `controlled`, and `full` policies, atomic single-use approval claim, expiration, immutable `approval_audit`, SSRF IP/DNS blocklist, path-traversal prevention, prompt-injection boundaries, and localhost-only API guard (`src/proxy.ts`).
- **Integrations & Analytics ([github.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/integrations/github.ts), [web-intel.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/integrations/web-intel.ts), [mcp-servers.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/mcp-servers.ts), [spreadsheet.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/spreadsheet.ts)):** Live GitHub inspection & approval-gated writes, SSRF-safe Web Intelligence, `@mastra/mcp` HTTP servers, real CSV + `.xlsx` funnel analytics, plus adapters for Tavily, Composio, Browserbase, and Jev.
- **Scheduled Workflows & Multi-Model Routing ([scheduler.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/scheduler.ts), [providers.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/providers.ts)):** Cron/interval persistence, non-overlapping execution, restart recovery, Nebius + local Ollama + OpenAI-compatible + Mock providers, complexity routing, fallback chains, and `model_usage_logs`.
- **Enterprise Operations Console ([WorkforceConsole.tsx](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/components/WorkforceConsole.tsx)):** Unified UI for Executions & DAG, Approval Centre, Agents/Skills/Memory, Schedules, Integrations & CSV/XLSX Analytics, Models & Usage, and 7 MeetUniversity Business Demonstrations.

## Architecture & Documentation

- [Architecture & 7 Mermaid Diagrams](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/docs/architecture.md)
- [Feature Audit (v1 vs v2)](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/docs/feature-audit.md)
- [Agent Orchestration & Collaboration](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/docs/agent-orchestration.md)
- [Durable Task Execution Engine](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/docs/task-execution.md)
- [Memory Architecture & Provenance](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/docs/memory-architecture.md)
- [Security & Approvals](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/docs/security-and-approvals.md)
- [Integrations](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/docs/integrations.md) · [Skills](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/docs/skills.md) · [Scheduled Workflows](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/docs/scheduled-workflows.md)
- [Testing & Evidence](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/docs/testing-and-evidence.md) · [Live vs. Mocked](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/docs/live-vs-mocked.md)
- [Costs & Dependencies](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/docs/costs-and-dependencies.md) · [Limitations](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/docs/limitations.md) · [Demo Script](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/docs/demo-script.md)

## Get Started

### Prerequisites
- **Node.js 22.13+** (verified on `v24.19.0`)
- **pnpm** (`11.21.0`)
- Optional: **Ollama** (`http://127.0.0.1:11434`) for local models, or API keys in `.env`

### Installation & Database Initialization
```sh
pnpm install --frozen-lockfile
cp .env.example .env
```
SQLite databases (`data/opencrewbot.db` and `data/mastra.db`) and incremental schema migrations (`schema_migrations` v1–v4) initialize automatically on first boot, seeding the 9 agents, 4 rooms, and default scheduled monitor.

### Development & Production Startup
```sh
# Development (listens on 127.0.0.1:3000)
pnpm dev

# Production build & start (listens on 127.0.0.1:3000)
pnpm build
pnpm start
```

### Verification Commands
```sh
pnpm exec next typegen
pnpm exec tsc --noEmit
pnpm lint
pnpm test
```

### Mock Mode vs. Live Integrations
Without `NEBIUS_API_KEY`, `OPENAI_API_KEY`, or `OPENCREWBOT_USE_OLLAMA=true`, OpenCrewBot runs model synthesis in mock mode while **real tools** (live `web_intel_fetch`, GitHub REST inspection, CSV/XLSX calculation, `MEMORY.md` persistence, SQLite workflows, and backend approval gates) still execute genuinely. Set `OPENCREWBOT_USE_OLLAMA=true` (with Ollama running) or add `NEBIUS_API_KEY`, `GITHUB_TOKEN`, `TAVILY_API_KEY`, `COMPOSIO_API_KEY`, `BROWSERBASE_API_KEY`, `TYPESAFE_API_KEY` to `.env` for live cloud services.

### Security Notes
OpenCrewBot assumes a single local owner with no multi-user login. Both `pnpm dev` and `pnpm start` bind `127.0.0.1` only, and [src/proxy.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/proxy.ts) rejects non-localhost hosts and cross-site browser requests. Do not expose to untrusted networks without adding authentication.

## License

[MIT](LICENSE) © 2026 Studio1HQ
