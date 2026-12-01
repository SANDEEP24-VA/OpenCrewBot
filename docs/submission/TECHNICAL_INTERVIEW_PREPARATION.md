# Technical Interview Preparation — OpenCrewBot 2.0

All references are **real files/functions/tables** verified in this repo. Honest about limitations. Use this to explain *why*, not just *what*.

---

## 1. Original source + what was added
**Simple:** OpenCrewBot began as a local Next.js chat workspace for specialized bots; OpenCrewBot 2.0 adds a durable multi-agent workforce. **Technical:** original Next.js App Router + Mastra `AgentController` + SQLite preserved; additive layers `planner`, `execution-engine`, `approvals`/`action-binding`, `tool-gateway`, `effectively-once`, `memory-files`, `skills`, `scheduler`, `connectors`/`mcp-servers`/`composio`, `integrations/github`, `providers`, `auth*`, `observability`, `open-crew-agent-browser`. No rebuild. **Files:** `src/lib/server/*`. **Why:** preserve working product; harden + extend. **Limitation:** not a rewrite of `@mastra` internals. **Q:** "What did you change in original source?" **A:** additive security + reliability + orchestration around existing `runtime.ts`. **Q:** "Hardest part?" **A:** effectively-once + approval integrity + safe extension of Mastra.

## 2. Chief of Staff planning
**Simple:** one complex instruction → validated task plan → agents execute. **Technical:** `src/lib/server/planner.ts` `planInstruction` → `ExecutionPlanSchema` (zod) `PlanTask{taskKey,title,description,assignedBotId,taskType,priority,complexity,dependencies,approvalRequired,approvalReason,timeoutMs,skills}`; Kahn cycle/integrity check; bounded repair; capability-matched heuristic fallback; `plannerSource`. **Q:** "Unknown bot id / cycle?" **A:** validated + repaired; integrity; fallback. **Q:** "Consultation vs execution?" **A:** planner returns plan; `executeWorkflowRun`.

## 3. DAG validation
**Technical:** topological sort; unknown deps rejected; self-loop; `UNIQUE(run_id,task_key)`; `advanceDependencies` propagation; `SUCCEEDED` gate. **Limitation:** runtime task injection `injectMidFlightInstruction` adds context, doesn't replan full DAG.

## 4. Parallel task execution
**Simple:** independent tasks run together. **Technical:** `executeWorkflowRun`, `DEFAULT_MAX_CONCURRENCY=3`, `Promise.allSettled`, `claimReadyTasks` atomic `UPDATE ... WHERE status='READY'`, `advanceDependencies` sequential release, `Promise.race` timeout + abort + drain. **Q:** "Bounded parallelism?" **A:** 3. **Q:** "Two workers claim same task?" **A:** atomic SQLite claim; one wins.

## 5. SQLite durability
**Tables:** `schema_migrations`, `bots`, `rooms`, `messages`, `conversations`, `settings`, `workflow_runs`, `workflow_tasks`, `workflow_events`, `approvals`, `approval_audit`, `delegations`, `memory_records`, `schedules`, `model_usage_logs`, `operation_idempotency`, `outbox`, `action_budgets`, `auth_sessions`, `auth_rate_limits`. **Migrations v1–v9** (`migrations.ts`, `CURRENT_SCHEMA_VERSION=9`, `runMigrations`, `db.batch` atomic). WAL + busy_timeout. **Q:** "Crash safe?" **A:** durable + lease + reaper + `recoverInterruptedRuns`.

## 6. Worker leases
`lease_owner`, `lease_expires_at`, `attempt_id`, renewal interval, `reapExpiredLeases`, `recoverInterruptedRuns`, `WORKER_ID`, retry `retryCount<maxRetries`, no re-run `SUCCEEDED`, attempt supersede.

## 7. Retries & timeouts
`maxRetries=2`, backoff `min(250*2^(n-1),3000)`, `task.timeoutMs`, `AbortController`, `AbortSignal.any`, `Promise.race`, `ac.abort`, drain `execPromise`, no persist after timeout/cancel.

## 8. At-least-once delivery
Honest base. See `docs/task-execution.md`. Not exactly-once. Supported side effects protected.

## 9. Effectively-once side effects
**Technical:** `src/lib/server/effectively-once.ts`. Stable op key + canonical `fingerprintFor`. Atomic `claimOperation`. `CREATED→CLAIMED→EXECUTING→SUCCEEDED`, `FAILED`, `OUTCOME_UNKNOWN`, `RECONCILIATION_REQUIRED`. Durable `result_json`. `runEffectivelyOnce`. **Provider idempotency where supported; not invented.** Ambiguous timeout → `OUTCOME_UNKNOWN`, no blind retry, reconciliation. **GitHub issue: no provider idempotency key.** **Q:** "Provider got write but response lost?" **A:** `OUTCOME_UNKNOWN`, reconcile/lookup, no auto retry.

## 10. Transactional outbox
`outbox` table; `enqueueOutbox`; `markSucceeded` inserts op success + outbox in one `client.batch`; `listPendingOutbox`/`markOutboxSent`; `recoverStuckOperations`; stuck/expired/duplicate/failed/uncertain.

## 11. Approval fingerprint binding
`src/lib/server/action-binding.ts`. `canonicalize` sorted keys, ordered arrays, drop undefined/non-finite, **credential keys stripped**. `CanonicalAction{version,sourceType,integration,operation,toolName,category,resource,arguments}`. `actionFingerprint=sha256`. `approvals.action_fingerprint`. `executeWithApprovalGate` recomputes; `claimApprovedExecution` atomic `UPDATE ... WHERE status='approved' AND executed_at IS NULL AND expires_at>? AND action_fingerprint=?`. Mismatch `execution_blocked_action_mismatch`. Rejected/expired/cancelled/replayed/concurrent → zero side effects. `approval_audit`. **Q:** "TOCTOU?" **A:** atomic claim. **Q:** "Argument altered after approval?" **A:** recompute → mismatch fail closed.

## 12. Tool Gateway
`src/lib/server/tool-gateway.ts` `authorizeAndExecute`, `wrapNativeTool`, `operationIdentity`. `enforceToolPolicy` (`approvals.ts`) → `evaluateToolPolicy` (`security.ts`). Enforces agent identity/permissions, runId, tool, integration, category, resource, targetHost, canonical args, approval, **persisted concurrency-safe `action-budget.ts`**, cancellation, idempotency. Native + MCP + Composio + GitHub + browser + QuickJS + delegation + external write.

## 13. MCP & Composio
`mcp-servers.ts` `MCPClient`, https/localhost, `wrapExternalTools` + `wrapExternalToolResult` untrusted + `enforceToolPolicy`, mutation approval. `composio.ts`, `wrapExternalTools`. **Composio meta-tools `COMPOSIO_MULTI_EXECUTE_TOOL`:** `authorizeComposioMulti` per-inner authorization + canonical inner fingerprint; non-read inner explicit approval; one approved inner can't authorize another; conservative fallback. **Provider-side per-action can't be proven w/o live `COMPOSIO_API_KEY`.** Tokens server-side; no frontend.

## 14. Prompt-injection protection
`wrapUntrustedContent`/`wrapExternalToolResult`, `<<<UNTRUSTED_DATA>>>`, `detectPromptInjectionSignals`, size/depth caps, malformed-safe; web/GitHub/MCP/Composio/browser/uploads untrusted; cannot approve via untrusted; `redactSecrets`.

## 15. SSRF protection
`assertSafeUrl`, scheme allowlist, `BLOCKED_HOSTNAMES`, `isPrivateOrReservedIp` (incl CGNAT/IPv6/IPv4-mapped), DNS `lookup`, `fetchWebIntel` manual redirect re-validate + no credential re-send, normalized host (scheme/port/brackets/IPv6/www) + `isIP`, `targetHost`, controlled allowlist, disallowed-integration hard-deny. **Residual DNS-rebinding TOCTOU** (no connect-time IP pinning) documented. Browser `assertSafeNavigation`.

## 16. Persistent memory
`memory-files.ts` Markdown + `memory_records` provenance `{scope,scopeId,section,authorType,authorId,reason,sourceTaskId,sourceConversationId,supersedesId,status,edited,createdAt,updatedAt}`. scopes agent/project/room/shared. `addMemoryWithProvenance`, `editMemory`, `syncManualMemoryEdit`, `getScopedMemorySummary`, redaction, supersede, isolation, `runOperationOnce` no dup, restart persisted. Gateway-wrapped `memory_add`/`memory_edit`.

## 17. Memory provenance & correction
provenance + manual edit override + supersede + `edited` + restart + correction respected. demo-6.

## 18. Dynamic skills
`skills.ts`, 8 skills `market-research,competitor-analysis,financial-modelling,presentation-creation,email-drafting,code-review,data-analysis,lead-generation`, `discoverSkillsForTask`, `formatSkillsForPrompt`, `load_skill`, permissions, dynamic discovery, `GET /api/skills`.

## 19. Model fallback + routing
`providers.ts`, `models.ts`. Mock default; Ollama; Nebius; OpenAI-compatible; `resolveMastraModelConfig`; complexity routing `routeModel`, `autoRouteModel`, `fallbackModels`, `generateTextWithFallback`, `model_usage_logs`, token+latency+cost. **Model providers NOT qualifying business integrations.**

## 20. Authentication
`auth.ts`,`auth-store.ts`,`proxy.ts`. Two modes local/authenticated. scrypt no default password; `OPENCREWBOT_SESSION_SECRET`; HMAC token; HttpOnly+SameSite+Secure; CSRF; `auth_sessions` + `auth_rate_limits`; expiry; **session rotation**; **revocation**; safe logout; no self-registration; **no bypass `/api/*`,SSE `/api/events`,tools** (`verifySessionActive`,fail-closed); localhost; **no multi-user.**

## 21. Security trade-offs
localhost default vs authenticated; single-owner vs multi-user; at-least-once+effectively-once vs exactly-once; conservative browser/Composio restrictions vs full autonomy; hard restrictions always.

## 22. Browser automation
`@mastra/agent-browser` + `@mastra/core`; **`OpenCrewAgentBrowser extends AgentBrowser` overrides public `getTools()`** wrapping every `browser_*` (`wrapNativeTool`); `browser_goto`/`browser_tabs` `assertSafeNavigation` + `assertSafeUrl`; `excludeTools`; session permissions; cancellation; **untrusted `wrapExternalToolResult`**; `toolCategory`. Browserbase CDP (`createSession`); no secrets to frontend. **Precise limitation:** framework-emitted tools; we use supported public subclassing; no monkey patch.

## 23. Testing strategy
unit/integration Node test runner `tests/*.test.ts` (78; 77+1 env-skipped); **Playwright 29 real Chrome isolated DB** `tests/e2e/*`; security regression `tests/04,08-14`; **failure-injection recovery**; **clean-env rehearsal**; **4-track CI**; no inflated; honest skips; `docs/submission/evidence`.

## 24. Business demonstrations
7 scenarios `demos.ts`, `scripts/capture-seven-demos.mjs`, `docs/submission/evidence/demos/*`, real CSV/XLSX, live GitHub, real scheduler, real memory+restart, approval rejection zero side effects, not `SUCCEEDED`-only.

---

## 20 challenging interview questions (actual repo)

1. **Crash exactly between provider success and local persistence.** `runEffectivelyOnce` `OUTCOME_UNKNOWN`, no retry, reconcile via provider id/lookup, human. Not exactly-once. (`effectively-once.ts`.)
2. **Two workers claim same task.** atomic `claimReadyTasks`; one `rowsAffected===1`; attempt-id supersede.
3. **Approval replay.** `executed_at IS NULL` atomic; `executed_at` set; blocked.
4. **Approval argument mutation.** recompute canonical sha256; mismatch fail closed.
5. **MCP injection.** untrusted wrapper + signals; can't approve via content.
6. **SSRF via redirect/private IP/DNS.** re-validate each redirect; `isPrivateOrReservedIp`; DNS; normalized host; **DNS-rebinding TOCTOU residual.**
7. **Workspace traversal.** `safeWorkspacePath`/`safeSpreadsheetPath`; `..`,drive,UNC,NUL,symlink realpath,case.
8. **Cancellation after provider got request.** can't recall; accurate distinction; `OUTCOME_UNKNOWN`.
9. **Restart recovery.** leases + reaper + `recoverInterruptedRuns` + `recoverStuckOperations`; no duplicate `SUCCEEDED`.
10. **Composio inner action.** per-inner auth + canonical inner fp; one approved can't authorize another; not provider-proven w/o key.
11. **Mastra browser unwrapped.** `OpenCrewAgentBrowser.getTools()`; if unsupported, documented; Ask-First; hard SSRF.
12. **QuickJS escape.** sandbox; `execute`; gateway inner; no connector bypass.
13. **Session forgery.** HMAC + server revocation + expiry + fail-closed; CSRF.
14. **CSRF in SSE.** GET + cookie + proxy auth; no mutation on SSE.
15. **Memory restart.** SQLite+Markdown; provenance; correction.
16. **Multi-user?** not implemented; single-owner honest.
17. **Exactly-once claim?** no; effectively-once where supported.
18. **DAG cycle.** Kahn; rejected.
19. **Skill injection.** skills trusted-local; external untrusted; permissions.
20. **Model fallback honesty.** fallbackUsed recorded; mock labelled; no fabricated; `model_usage_logs`.

**Prepared; verified against real code.**
