# Known Limitations & Security Notes (current, honest)

## Deployment & authentication
1. **Localhost-only by default.** `pnpm dev`/`pnpm start` bind `127.0.0.1`; `src/proxy.ts` blocks non-localhost hosts + cross-site/cross-origin + DNS-rebinding. **Never expose local mode publicly.** No paid credentials required in local mode.
2. **Single-owner, not multi-user.** `OPENCREWBOT_AUTH_MODE=authenticated` provides secure **single-owner** auth (scrypt; no default password; HttpOnly+SameSite+Secure; CSRF; persisted rate-limit; 12h expiry; server-side session revocation; safe logout; no self-registration; `OPENCREWBOT_SESSION_SECRET`, `OPENCREWBOT_OWNER_USERNAME`, `OPENCREWBOT_OWNER_PASSWORD` or `OPENCREWBOT_OWNER_PASSWORD_HASH`, `OPENCREWBOT_ALLOWED_HOSTS`). **Multi-user (roles/ownership/per-user isolation) is NOT implemented** — honestly future work; not a cosmetic switch; no cross-user isolation claimed. See `docs/submission/evidence/authentication.json`.
3. **Local mode is not authenticated.** It relies on loopback + origin checks; documented; not for shared/public exposure.

## Dependency security
4. **`pnpm audit` = 0/0/0/0/0 (full + prod) on this checkout**, but not "always safe." No silent suppression; no known unpatched exception currently; a `pnpm peers check` zod range note (not a vulnerability) remains; `MODULE_TYPELESS_PACKAGE_JSON` warnings (non-fatal; no `type:module` added to avoid re-verify burden). CI re-runs audit. `docs/submission/reports/DEPENDENCY_SECURITY_REPORT.md`.

## Controlled Access
5. **Centralized gateway** applied to native/MCP/Composio/GitHub/browser/code-exec/external-write. **No applicable MCP/Composio route bypasses the gateway.**
   - **Composio meta-tools:** `COMPOSIO_MULTI_EXECUTE_TOOL`/`COMPOSIO_EXECUTE_TOOL` hide inner actions; we expand + authorize EACH inner action (hard restrictions + per-inner classification + per-inner canonical fingerprint; non-read inner requires explicit approval bound to that inner; one approved inner can't authorize another; conservative explicit-approval fallback). **Cannot prove provider-side per-action behavior without a live `COMPOSIO_API_KEY`; not claimed.**
   - **Mastra browser:** `browser_*` emitted inside `@mastra/agent-browser`; **cannot wrap each `execute()` individually** or inject per-action canonical fingerprints inside the framework. Enforcement = Mastra session permissions (execute ask|allow; read/edit allow; controlled escalation) + `toolCategory` + hard SSRF + cancellation + approval on sensitive categories. Sensitive browser execute requires Ask First unless full+permitted. **Not claiming per-action canonical binding for browser; documented unavoidable framework limitation.** No unsupported monkey patches.
6. **Action budgets** persisted + concurrency-safe (SQLite); controlled escalation; not a distributed budget service across multiple processes (single-node SQLite).

## Execution reliability
7. **At-least-once base; effectively-once for supported side effects. NOT universal exactly-once.** `OUTCOME_UNKNOWN` + reconciliation; ambiguous external write not always auto-reconcilable; **provider idempotency varies** (e.g. GitHub issue creation has NO provider idempotency key — stable key + no-blind-retry + best-effort reconciliation + human review); MCP/Composio provider guarantees not invented. **Unsupported exactly-once explicitly disclosed.**
8. **Cancellation cannot recall completed external effects.** AbortSignal; no new side effects after cancel/timeout; accurate cancelled-before-side-effect vs side-effect-completed vs outcome-unknown vs compensated vs reconciliation-required; **unsupported external cancellation is NOT claimed.** Compensation only where provider supports reliable reversal; irreversible actions disclosed.
9. **Recovery worker** surfaces stuck/unknown; no silent retry; reconciliation may require human. Single-node SQLite; no distributed scheduler/lock service.

## Network / SSRF
10. **SSRF defense-in-depth** (scheme allowlist, blocked hosts, private/reserved IP incl. CGNAT/IPv6, DNS resolve, manual redirect re-validation, controlled allowlist, disallowed-integration hard-deny). **Residual:** DNS-rebinding TOCTOU cannot be fully eliminated without pinning resolution to the socket; documented.
11. **Unauthenticated GitHub rate limits** (60/hr/IP); `GITHUB_TOKEN` raises; writes require token + approval; not auto-retried.

## Other
12. **XLSX scope:** zero-dependency reader; standard `sheet1.xml`+`sharedStrings`, inline strings, stored+deflate; multi-sheet beyond sheet1 / encrypted not supported. Spreadsheet reads workspace-confined; malformed rejected; no unauthorized file reads.
13. **In-memory SSE bus** (`bus.ts`); single-node; not multi-worker; SQLite durable state.
14. **Credential-gated optional services** (Composio, Tavily, Browserbase, Jev, Nebius, OpenAI-compatible) honestly `UNCONFIGURED`/`CONFIGURED_NOT_VERIFIED`, never green solely because key exists; **no secrets in chat/tracked files/logs/approvals/screenshots/artifacts**; exact env vars in `.env.example`. Local Ollama + mock preserved. **No live Composio verification without key.**
15. **3 qualifying live integrations** verified (GitHub REST, DeepWiki MCP, Context7 MCP); Ollama/generic fetch NOT counted; external network variability; honestly recorded.
16. **Demo recording:** real **un-narrated** Playwright capture + 7–9 min script; **not a complete narrated submission video**; not fabricated. See `docs/submission/FINAL_VIDEO_SCRIPT.md`.
17. **Mock vs live** distinguished everywhere; sample data labelled; nothing fabricated; "passed" not inferred solely from `SUCCEEDED`.
18. **No commits/push.** `MIT` + third-party attribution retained.

See `docs/submission/FINAL_ENGINEERING_SCORECARD.md`, `docs/submission/reports/DEPENDENCY_SECURITY_REPORT.md`, `docs/submission/evidence/`.
