# Testing & Verification Evidence

## Automated Test Suite (`pnpm test`)
Executed via Node.js v24.19.0 native test runner (`node --import ./tests/register.mjs --test tests/*.test.ts`) against isolated temporary `OPENCREWBOT_DATA_DIR` databases.

| Test File | Scope Covered | Latest Run Result |
| --- | --- | --- |
| [01-migrations-and-seeding.test.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/tests/01-migrations-and-seeding.test.ts) | Incremental SQLite migrations (v1–v4), 9 agents, 4 rooms, default schedule, Dynamic Agent Factory preview/CRUD/dependency check | 2/2 Passed |
| [02-planner-and-execution-engine.test.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/tests/02-planner-and-execution-engine.test.ts) | Chief of Staff DAG cycle/bot validation, bounded repair, parallel concurrency, sequential deps, idempotency, retries, timeout failure propagation, mid-flight injection, crash restart recovery | 3/3 Passed |
| [03-collaboration-memory-skills.test.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/tests/03-collaboration-memory-skills.test.ts) | Delegation protocol, depth/circular/duplicate guards, secret redaction, room/project isolation, manual memory edit superseding, 8+ reusable skills & discovery | 3/3 Passed |
| [04-security-and-approvals.test.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/tests/04-security-and-approvals.test.ts) | `ask`/`controlled`/`full` policies, TOCTOU approval claim & replay blocking, rejected action `0` side-effect proof, expiry, audit trail, SSRF/path/prompt-injection guards | 3/3 Passed |
| [05-spreadsheet-schedules-models.test.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/tests/05-spreadsheet-schedules-models.test.ts) | Real CSV & binary `.xlsx` parsing + funnel math, cron validation, pause/resume, due-tick scheduled execution, complexity routing, honest `null` cost | 3/3 Passed |
| [06-integrations-and-demos.test.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/tests/06-integrations-and-demos.test.ts) | Live MeetUniversity Web Intel, GitHub REST/contract fallback, local HTTP MCP (`@mastra/mcp`), all 7 MeetUniversity Business Demos, Phase 12 Unfamiliar Business Challenge | 4/4 Passed |
| [07-api-security-and-live-providers.test.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/tests/07-api-security-and-live-providers.test.ts) | `src/proxy.ts` localhost/cross-site guard, Next.js Route Handlers, live DeepWiki MCP (`https://mcp.deepwiki.com/mcp`), live local Ollama inference + `model_usage_logs` | 4/4 Passed |

**Total:** 22/22 tests passed (0 failed, 0 skipped).

## Static & Build Checks
- `pnpm exec next typegen && pnpm exec tsc --noEmit`
- `pnpm lint`
- `pnpm build` (production build)
