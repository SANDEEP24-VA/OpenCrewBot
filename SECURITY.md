# Security Policy

OpenCrewBot 2.0 is **local-first**. Two deployment modes; **single-owner, not multi-user**.

## Deployment modes
- **Local (`OPENCREWBOT_AUTH_MODE=local`, default):** localhost-only. `127.0.0.1` binding + `src/proxy.ts` (localhost `Host`, same-origin `Sec-Fetch-Site`/`Origin`, `OPENCREWBOT_ALLOWED_HOSTS`, DNS-rebinding). **Never expose to public networks in local mode.**
- **Authenticated (`OPENCREWBOT_AUTH_MODE=authenticated`):** secure **single-owner** auth before app/API access. `src/lib/server/auth.ts` + `auth-store.ts`. **scrypt** password hashing (no default password; `OPENCREWBOT_OWNER_PASSWORD_HASH` preferred; `OPENCREWBOT_OWNER_PASSWORD` supported; `OPENCREWBOT_OWNER_USERNAME`; `OPENCREWBOT_SESSION_SECRET>=16`). Secure session cookie **HttpOnly + SameSite=Lax + Secure-over-HTTPS**; **CSRF** double-submit + constant-time; **login rate limiting (persisted)**; **session expiration (12h)**; **server-side session revocation**; **safe logout**; **no public self-registration**. Secrets env-configured, never committed/returned. **Multi-user NOT implemented** (future work; no cross-user isolation claimed). See `docs/limitations.md`, `docs/submission/evidence/authentication.json`, `tests/13-owner-auth.test.ts`.

## Security model
- **Centralized Tool Authorization Gateway** (`src/lib/server/tool-gateway.ts` `authorizeAndExecute`/`wrapNativeTool`) + `enforceToolPolicy`. Every applicable agent-triggered operation (native Mastra, **MCP**, **Composio**, **GitHub**, **browser**, **code execution**, external write) passes through before execution. Enforces agent identity/permissions, run ID, tool, integration, category, resource, target host, canonical args, approval state, persisted concurrency-safe **action budget**, cancellation, idempotency identity. **No applicable MCP/Composio route bypasses.** Documented unavoidable Mastra browser limitation. See `docs/security-and-approvals.md`, `docs/submission/evidence/approval-enforcement.json`.
- **Three-tier backend approvals:** `ask` / `controlled` / `full`. Not UI-only.
  - **Ask First:** every sensitive external + external write requires explicit approval; missing fails closed; rejected not executed; execute follows policy.
  - **Controlled:** allowed categories/integrations (hard-deny disallowed)/resource scopes/allowed hosts (resolved destination)/maxActionsPerRun (persisted, concurrency-safe)/time+budget/prohibited/escalation; agent-specific.
  - **Full:** autonomous only for permitted; **hard restrictions always** (private network/SSRF, secrets, workspace, disallowed integrations, dangerous commands, prohibited actions).
- **Approval-to-action integrity:** `src/lib/server/action-binding.ts`. Canonical + SHA-256 `action_fingerprint`; bound to sourceType+integration+operation+toolName+category+resource+**all** args; argument alteration fails closed; **single-use atomic claim** (TOCTOU); expiry; **replay blocked**; concurrent claims at-most-one; **cancellation before execution**; secrets stripped. Rejected/expired/cancelled/mismatched/replayed/concurrent → **zero side effects**. `approval_audit`.
- **Workspace isolation:** `safeWorkspacePath`/`safeSpreadsheetPath`; traversal/drive/UNC/symlink; task-generated safe.
- **SSRF:** `assertSafeUrl`, protocol allowlist, blocked hosts, private/reserved IP (incl CGNAT/IPv6), DNS resolve, **manual redirect validate-before-request**, no credential re-send; controlled allowlist; disallowed-integration hard-deny. **Residual:** DNS-rebinding TOCTOU (no connect-time IP pinning); documented.
- **Prompt injection:** `<<<UNTRUSTED_DATA>>>`, injection signals, size/depth caps; web/GitHub/MCP/Composio/browser/uploads untrusted; cannot approve via untrusted content.
- **Code execution:** `execute_typescript` category `execute`; gateway; gateway-wrapped inner tools (no bypass); sandboxed QuickJS; policy.
- **Secrets:** redaction; MCP/Composio tokens server-side; no `.env`/secrets in tracked files, logs, approvals, screenshots, verification artifacts; canonicalization strips credentials; no secrets in chat.
- **MCP:** `@mastra/mcp`; https/localhost; SSRF; untrusted; `wrapExternalTools`; mutation requires approval; `@modelcontextprotocol/*` pinned.
- **Effectively-once (not universal exactly-once):** `effectively-once.ts`; stable keys; atomic claims; durable results; `OUTCOME_UNKNOWN` + reconciliation; outbox; recovery; cancellation; provider idempotency where supported (GitHub issue: none documented); unsupported exactly-once disclosed. **Base execution at-least-once.** See `docs/task-execution.md`, `docs/submission/evidence/execution-reliability.json`.

## Dependency security
`next@16.4.6`. **`pnpm audit` + `pnpm audit --prod` = 0/0/0/0/0 on this checkout.** Targeted pnpm `overrides`; no broad suppression; no known unpatched exception; honest not-"always-zero". CI `pnpm audit --audit-level=high` + `--prod`. `docs/submission/reports/DEPENDENCY_SECURITY_REPORT.md`, `docs/submission/evidence/dependency-security.json`. `@mastra/agent-browser@0.7.0` removes `extract-zip`; Browserbase preserved.

## Reporting a vulnerability
Report privately to maintainers (no public issue with exploit details): reproduction, impact, affected version.

## Execution guarantee
At-least-once base + effectively-once for supported side effects; cancellation prevents *new* persisted side effects; cannot recall completed external; not universal exactly-once.
