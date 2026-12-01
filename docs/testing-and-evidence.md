# Testing & Verification Evidence

## Automated Test Suite (`pnpm test`)
Executed via Node.js v24.19.0 native test runner (`node --import ./tests/register.mjs --test tests/*.test.ts`) against isolated temporary `OPENCREWBOT_DATA_DIR` databases.

| Test File | Scope Covered | Latest Run Result |
| --- | --- | --- |
| [01-migrations-and-seeding.test.ts](tests/01-migrations-and-seeding.test.ts) | Incremental SQLite migrations (v1–v4), 9 agents, 4 rooms, default schedule, Dynamic Agent Factory preview/CRUD/dependency check | 2/2 Passed |
| [02-planner-and-execution-engine.test.ts](tests/02-planner-and-execution-engine.test.ts) | Chief of Staff DAG cycle/bot validation, bounded repair, parallel concurrency, sequential deps, idempotency, retries, timeout failure propagation, mid-flight injection, crash restart recovery | 3/3 Passed |
| [03-collaboration-memory-skills.test.ts](tests/03-collaboration-memory-skills.test.ts) | Delegation protocol, depth/circular/duplicate guards, secret redaction, room/project isolation, manual memory edit superseding, 8+ reusable skills & discovery | 3/3 Passed |
| [04-security-and-approvals.test.ts](tests/04-security-and-approvals.test.ts) | `ask`/`controlled`/`full` policies, TOCTOU approval claim & replay blocking, rejected action `0` side-effect proof, expiry, audit trail, SSRF/path/prompt-injection guards | 3/3 Passed |
| [05-spreadsheet-schedules-models.test.ts](tests/05-spreadsheet-schedules-models.test.ts) | Real CSV & binary `.xlsx` parsing + funnel math, cron validation, pause/resume, due-tick scheduled execution, complexity routing, honest `null` cost | 3/3 Passed |
| [06-integrations-and-demos.test.ts](tests/06-integrations-and-demos.test.ts) | Live MeetUniversity Web Intel, GitHub REST/contract fallback, local HTTP MCP (`@mastra/mcp`), all 7 MeetUniversity Business Demos, Phase 12 Unfamiliar Business Challenge | 4/4 Passed |
| [07-api-security-and-live-providers.test.ts](tests/07-api-security-and-live-providers.test.ts) | `src/proxy.ts` localhost/cross-site guard, Next.js Route Handlers, live DeepWiki MCP (`https://mcp.deepwiki.com/mcp`), live local Ollama inference + `model_usage_logs` | 4/4 Passed |
| [08-approval-argument-binding.test.ts](tests/08-approval-argument-binding.test.ts) | canonical action + SHA-256 binding; approve A/execute A once; mismatch (repo/title/body/operation) blocked; GitHub body bound; rejected/expired zero side effects; concurrent at-most-one; no credentials | 6/6 Passed |
| [09-workspace-path-traversal.test.ts](tests/09-workspace-path-traversal.test.ts) | `safeWorkspacePath`/`safeSpreadsheetPath`; `../../`, backslash, Windows drive/UNC, NUL, absolute escape, symlink escape, missing file, directory, non-spreadsheet; valid CSV/XLSX; `defaultTaskExecutor` can't escape `DATA_DIR`; existing spreadsheet workflows | 3/3 + 1 env-skipped |
| [10-permission-enforcement.test.ts](tests/10-permission-enforcement.test.ts) | `CODE_MODE_TOOL`=execute; `evaluateToolPolicy` all 3 modes; MCP read/write; Composio read/write; GitHub reads/writes; `enforceToolPolicy`; allowed/disallowed host; budget; missing/rejected approval | 7/7 Passed |
| [11-untrusted-external.test.ts](tests/11-untrusted-external.test.ts) | `wrapExternalToolResult`/`wrapExternalTools`; structure + metadata; malformed/oversized; injection signals; actual MCP pipeline injection; Composio-shaped path | 3/3 Passed |
| [12-execution-reliability.test.ts](tests/12-execution-reliability.test.ts) | concurrent idempotency atomic; timeout in cancellable op; no output after timeout; `runOperationOnce`; cancelled no side effects; worker interruption recovery | 5/5 Passed |

**Total:** 46/46 tests passed + 1 environment-skipped (symlink) = **47 collected**; 0 failed. (Previously 22/22.) Run: `pnpm test`. **Next.js 16.4.6.**

## Static & Build Checks
- `pnpm install --frozen-lockfile`
- `pnpm exec next typegen && pnpm exec tsc --noEmit`
- `pnpm lint`
- `pnpm test`
- `pnpm audit --prod`
- `pnpm build` (production build)

## Phase F — Dependency Security Triage (`pnpm audit --prod`, Next.js 16.4.6)
Baseline before hardening: **1 critical, 17 high, 19 moderate, 1 low**. `next` itself is patched (16.4.6, no `next` advisory). Remaining transitive vulnerabilities are **not** fully remediated; no broad audit exceptions; no functionality removed. See `docs/limitations.md`. Explicit unresolved table (patched target ≠ applied; targeted `pnpm.overrides` + regression tests recommended as a follow-up; `pnpm audit` exits 1):

| Package | Severity | GHSA | Vulnerable | Patched target | Path | Reachability / note |
| --- | --- | --- | --- | --- | --- | --- |
| `cross-spawn` 7.0.6 | critical | GHSA-ghv9-86vm-4v8m | `>=7.0.0 <7.1.0` | `>=7.1.0` | `@composio/mastra>@mastra/core>execa`, `@mastra/agent-browser>@mastra/core>execa`, `@mastra/mcp>@modelcontextprotocol/client`, `@mastra/mcp>@modelcontextprotocol/ext-apps` | Windows command injection; **targeted `pnpm.overrides cross-spawn>=7.1.0 <8` recommended**; regression `tests/06,07` |
| `@modelcontextprotocol/node` 2.0.x | high | GHSA-f897-62hf-6gxq | `>=2.0.0 <2.1.0` | `>=2.1.0` | `@mastra/mcp>@modelcontextprotocol/node` | MCP HTTP body/batch limits; app is MCP **client**; patched target `2.1.0` |
| `@modelcontextprotocol/server` 2.0.x | high/moderate | GHSA-46jr-4wx8-v453, GHSA-jm63-cq47-j5jp, GHSA-rvq5-wwqv-78pq | `>=2.0.0 <2.3.0` | `>=2.3.0` | `@mastra/mcp>@modelcontextprotocol/ext-apps`, `…node` | server pkg transitive; app not exposing MCP server; `>=2.3.0` |
| `@modelcontextprotocol/client` 2.2.0 | moderate | GHSA-6prh-2h8m-c8cw | `>=2.0.0 <2.3.0` | `>=2.3.0` | `@mastra/mcp` | cross-origin redirect re-send headers/body; app passes Bearer; `>=2.3.0` |
| `@hono/node-server` | moderate | GHSA-jpvv-r467-5p4w, GHSA-rmxm-3fg6-px4f | `<1.19.18` / `>=1.19.10<2.1.3` | `>=1.19.18` / `>=2.1.3` | `@mastra/mcp>@modelcontextprotocol/node>@hono/node-server` | reverse-proxy path; localhost app |
| `hono` 4.x | low/moderate | GHSA-3gg2-335m-rxc6, GHSA-4m76-xfj5-7975, GHSA-h7mg-cq63-vhpq, GHSA-46wx-v44x-9hh2, GHSA-4h7h-rv7c-7m2v | `<4.13.16` | `>=4.13.16` | `@composio/mastra>@mastra/core`, `@mastra/mcp` | transitive; `>=4.13.16` |
| `undici` 6/7.x | high/moderate | GHSA-2m5v-pch6-74hx, GHSA-4w7w-5xrc-9h26, GHSA-qrxm-fqhp-jwvm, GHSA-xjj6-f33q-929c, GHSA-4qv8-2p9j-2685, GHSA-f72v-6w45-q472, GHSA-9fm3-97px-rjf6, GHSA-55wc-3pg8-jfw6 | `<6.29.1` / `<7.30.1` | `>=6.29.1` / `>=7.30.1` | `@composio/core`, `@composio/mastra`, `@mastra/agent-browser>…webdriverio`, `@mastra/core`, `openai` | TLS/redirect/DoS; `pnpm.overrides undici` per-major recommended |
| `lodash` 4.17.21 | high/moderate | GHSA-r5fr-rjxr-66jc, GHSA-xxjr-mmjv-4gpg | `>=4.0.0 <=4.17.23` | `>=4.17.24` | `@mastra/agent-browser>agent-browser>node-simctl>@appium/logger` | `_.template` injection / proto-pollution; `>=4.17.24` |
| `extract-zip` 2.0.1 | high | GHSA-jmr9-qjv8-65gv, GHSA-7pqw-9j4j-h8q3 | `<=2.0.1` | `>=2.0.2` | `@mastra/agent-browser>agent-browser>webdriverio>@puppeteer/browsers` | symlink arbitrary write; `>=2.0.2` |
| `basic-ftp` | high/moderate | GHSA-c475-qrg2-pj4r, GHSA-r4jh-29pc-gfqr, GHSA-5pm8-86m8-9m6r | `<=6.2.3` | `>=6.2.4` | `@mastra/agent-browser>…webdriverio>@puppeteer/browsers>proxy-agent>get-uri` | DoS; `>=6.2.4` |
| `follow-redirects` 1.16.1 | high | GHSA-mrwp-f3q8-3g9p | `>=1.16.0 <=1.16.1` | `>=1.16.2` | `@mastra/tavily>@tavily/core>axios`, `@tavily/core>axios` | sensitive headers across redirects; `>=1.16.2` |
| `re2js` | high | GHSA-gg6h-894w-4m9c | `>=2.2.0 <2.8.7` | `>=2.8.7` | `@composio/core>@composio/json-schema-to-zod`, `@mastra/mcp` | quadratic DoS; `>=2.8.7` |
| `zod` 3.25.76 | high | GHSA-mrhx-c7xc-m3w5 | `<4.6.6` | `>=4.6.6` | `@mastra/agent-browser` (peer zod 3.25) | memory exhaustion; app `zod@4.6.7`; `@mastra/agent-browser` resolves `zod@3.25.76`; `>=4.6.6` if compatible |
| `glob`/`minimatch` | moderate | GHSA-3g3m-2fjr-6pw4, GHSA-g3hv-75wg-m249 | `<13.0.7` / `<11.0.1` | `>=13.0.7` / `>=11.0.1` | `@mastra/agent-browser>agent-browser>…` | `@mastra/agent-browser` subtree |
| `@mastra/agent-browser` subtree | high+ | (transitive) | — | patched above | **required dep** `@mastra/agent-browser@0.5.3→agent-browser@0.19.0`, webdriverio, @puppeteer, etc. | vulnerable even when browser feature unused; `pnpm-workspace allowBuilds agent-browser:true`; **not removing functionality**; `allowBuilds` not changed |

**Unresolved summary:** `pnpm audit --prod` = **1 critical + 17 high + 19 moderate + 1 low = 38** (Next.js 16.4.6 itself clean). Recommended focused follow-up: targeted `pnpm.overrides` for `cross-spawn@^7.1.0`, `@modelcontextprotocol/*@>=2.3.0/2.1.0`, `undici` per-major `>=6.29.1/>=7.30.1`, `lodash@>=4.17.24`, `extract-zip@>=2.0.2`, `follow-redirects@>=1.16.2`, `zod@>=4.6.6`, `hono@>=4.13.16`, `@hono/node-server@>=1.19.18/2.1.3`, `basic-ftp@>=6.2.4`, `re2js@>=2.8.7`, `glob`, `minimatch`; bump `@mastra/mcp`/`@mastra/agent-browser`/`@composio/*` to releases embedding patched deps; re-run full suite. Not applied here to avoid destabilizing pinned `@mastra/*`.


## CURRENT STATE (post FINAL ELITE UPGRADE; supersedes 'not remediated' notes above)
- **pnpm audit = 0/0/0/0/0; pnpm audit --prod = 0/0/0/0/0.** Baseline 17 -> 0. @mastra/agent-browser->0.7.0 removed extract-zip; @hono/node-server->2.1.6; undici->7.30.1; @modelcontextprotocol/node->2.1.2; removed stale glob override. No silent suppression. docs/submission/reports/DEPENDENCY_SECURITY_REPORT.md, docs/submission/evidence/dependency-security.json. CI pnpm audit --audit-level=high + --prod. (Historical 'unresolved' tables above are superseded.)
- **Tests:** 71 unit/integration (70 pass + 1 env-skipped); **21 Playwright E2E**; 	sc+eslint+
ext build; CI 4-track. 	ests/14-tool-gateway.test.ts; 	ests/13; 	ests/live.
- **Evidence:** docs/submission/evidence/ (dependency-security, browser-e2e-report, live-integrations+live/*, approval-enforcement, execution-reliability, authentication, memory-persistence, seven-demos, demo-recording.webm). docs/submission/FINAL_ENGINEERING_SCORECARD.md. **CONDITIONALLY SUBMISSION READY.** Not claiming universal exactly-once; multi-user not implemented; un-narrated video + script.
