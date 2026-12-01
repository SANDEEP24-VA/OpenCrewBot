# Known Limitations & Security Notes

1. **Single-Owner Local Deployment Model:** OpenCrewBot has no multi-user login system. Access control relies on binding `127.0.0.1` in `pnpm dev` / `pnpm start` plus `src/proxy.ts` host and same-origin checks. Do not expose to the public internet without adding real authentication (OIDC/session auth).
2. **Next.js patched to `16.4.6`:** The previous `next@16.4.0` emitted a `next build` security-advisory warning; working tree bumps `next` + `eslint-config-next` to **`16.4.6`** (latest stable; `pnpm install --frozen-lockfile`, `next typegen`, `tsc`, `eslint`, `pnpm test`, `next build` green; `pnpm audit` no `next` advisory). **Remaining transitive vulnerabilities are documented in `docs/testing-and-evidence.md` / `docs/implementation/MASTER_EXECUTION_LOG.md` (`pnpm audit --prod`: 1 critical, 17 high, 19 moderate, 1 low; not yet fully remediated).**
3. **Unauthenticated GitHub Rate Limits:** Without `GITHUB_TOKEN`, `api.github.com` enforces a strict 60 req/hr shared IP limit. Setting a free read-only `GITHUB_TOKEN` resolves this immediately.
4. **In-Memory SSE Event Bus:** Live browser updates (`bus.ts`) run in-process, which fits single-node local execution; multi-worker horizontal scaling would require Redis/DB pub-sub.
5. **Credential-Gated External Services:** Composio OAuth (Gmail/Slack/Notion), Browserbase cloud browsers, Tavily web search, and Jev routing require external API keys and could not be live-tested without user credentials.
6. **XLSX Scope:** The zero-dependency `.xlsx` reader parses standard `sheet1.xml` with `sharedStrings.xml`, inline strings, stored (`method=0`), and deflate (`method=8`) ZIP entries. Multi-sheet workbooks beyond `sheet1.xml` or encrypted spreadsheets are not supported.
7. **Browser UI E2E:** API route contracts, Next.js build, and React TypeScript/ESLint checks all passed, while interactive browser Playwright UI clicking was not separately executed. `playwright-core@1.64.0` is scaffolded but no Playwright/`@playwright/test` browser E2E suite exists yet; no browser binary downloaded (system Chrome/Edge available). **Not a defect in app code; test-coverage gap.**
8. **At-least-once, not exactly-once:** see `docs/task-execution.md`. Side effects must be idempotent; `runOperationOnce` protects memory/delegation; cancellation/timeout prevents *new* persisted side effects but cannot recall already-completed external effects; controlled-mode MCP/Composio enforcement is partial (`enforceToolPolicy`; Mastra `ask` for `mcp`/`execute`).

## Ultimate-mission addendum
- **package `version` `2.0.0`**; **`type:module` NOT added** (would require full re-verify; `MODULE_TYPELESS_PACKAGE_JSON` warnings remain, non-fatal); `SECURITY.md`, `docs/SUBMISSION.md`, `docs/submission/`.
- **`pnpm audit --prod` remediated via `pnpm-workspace.yaml` `overrides` + `next@16.4.6`:** 38?17 (0 critical, 9 high, 8 moderate); `extract-zip` no patched release; `undici`; `@mastra/agent-browser`. **not zero.** `tests` + `build` still green.
- **Browser E2E:** `@playwright/test` + real Chrome; `pnpm test:e2e`; partial (3 journeys); `playwright-core` retained. **no recorded video/screenshots.**
- **3+ live:** GitHub REST, DeepWiki MCP, **Context7 MCP** (+ Ollama not counted); sanitized `docs/submission/evidence/live-integrations.json`. **external credentials not configured.**
- **SSRF:** `fetchWebIntel` manual redirect validate-before-request; **DNS-rebinding TOCTOU residual**; MCP URL validation.
- **`@modelcontextprotocol/client@2.3.0`** + overrides. **`github_issues`?`github_create_issue`.**
- **CI** `.github/workflows/ci.yml`. **CONDITIONALLY SUBMISSION READY.**
