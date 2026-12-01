# Security Policy

OpenCrewBot 2.0 is a **single-owner local-first** application. There is **no multi-user login**; access control = binding `127.0.0.1` + `src/proxy.ts` (localhost `Host`, same-origin `Sec-Fetch-Site`/`Origin`, `OPENCREWBOT_ALLOWED_HOSTS`). **Do not expose to untrusted networks without adding real authentication.** See `docs/security-and-approvals.md`, `docs/limitations.md`, `docs/live-vs-mocked.md`.

## Security model
- **Three-tier backend approvals:** `ask` / `controlled` / `full`. `evaluateToolPolicy` + `enforceToolPolicy` enforced immediately before tool side effects (not just UI). `controlled` allowed-categories + allowed-hosts + per-run budget + escalation; `full` still hard-gated (SSRF/path/secret).
- **Approval-to-action integrity:** `src/lib/server/action-binding.ts`. Canonical serialization + SHA-256 `action_fingerprint`. Single-use atomic `claimApprovedExecution`. Fail closed. Rejected/expired/cancelled/mismatched/replayed/concurrent → **zero side effects**. No credentials in approval records/previews/events/audit. **At-least-once, not exactly-once.**
- **Workspace isolation:** `safeWorkspacePath` / `safeSpreadsheetPath` confine to `DATA_DIR`; traversal/drive/UNC/symlink rejection; task-generated spreadsheet safe.
- **SSRF:** `assertSafeUrl`, private/reserved IP block, DNS check, **manual redirect validate-before-request**, no credential re-send. MCP URL validation. **Residual:** DNS-rebinding TOCTOU between validation and connection (no custom connect-time IP pinning); external provider cancellation not guaranteed. Documented.
- **Prompt injection:** `<<<UNTRUSTED_DATA>>>`, injection signals, size/depth caps. Web/GitHub/MCP/Composio/browser/uploads treated as untrusted.
- **Secrets:** `redactSecrets` on memory; MCP tokens server-side; no `.env` committed; no keys in logs/approvals.
- **Localhost:** `proxy.ts`. **MCP/Composio:** hard SSRF + approval-on-mutation.

## Dependency security
`next@16.4.6`. `pnpm audit --prod` residual transitive vulnerabilities are documented in `docs/testing-and-evidence.md`. `pnpm-workspace.yaml` targeted `overrides`. **Not zero.** No broad suppressions.

## Reporting a vulnerability
Please report privately to the maintainers (do not open a public issue with exploit details). Provide reproduction, impact, affected version.

## Execution guarantee
**At-least-once** + `operation_idempotency` + `claimApprovedExecution`. Cancellation prevents *new* persisted side effects; cannot recall completed external effects. See `docs/task-execution.md`.
