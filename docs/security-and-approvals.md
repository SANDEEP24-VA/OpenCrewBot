# Security & Human Approval Architecture

Implemented in [src/lib/server/security.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/security.ts), [src/lib/server/approvals.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/approvals.ts), and [src/proxy.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/proxy.ts).

## 1. Three Backend-Enforced Permission Levels
Evaluated in `evaluateToolPolicy()`:
- **`ask` (Ask First):** Read and agent-local memory tools proceed; all external writes, browser actions (`execute`), and mutating MCP/Composio actions (`mcp`) require explicit human approval.
- **`controlled` (Controlled Access):** Pre-approved categories (`allowCategories`, default `["read", "edit"]`) execute within a per-run budget (`maxActionsPerRun`, default `15`) and optional `allowedHosts` allowlist. Exceeding the budget, contacting unlisted hosts, or attempting any external write escalates to human approval.
- **`full` (Full Access):** Permitted tools execute autonomously while remaining subject to hard SSRF, path-traversal, and secret-redaction guardrails.

## 2. Fail-Closed Approval Gate & TOCTOU Protection
- Every sensitive side effect passes through `executeWithApprovalGate(params, sideEffectFn)` immediately before execution.
- Without a valid `approvalId`, `createApprovalRequest()` writes a `pending` row (default TTL 30 minutes) and throws `ApprovalRequiredError` without invoking `sideEffectFn`.
- With an `approvalId`, `claimApprovedExecution()` atomically executes:
  ```sql
  UPDATE approvals SET executed_at = ?
  WHERE id = ? AND status = 'approved' AND executed_at IS NULL AND expires_at > ?
  ```
- Rejected, expired, cancelled, or already-consumed approvals fail closed with `ApprovalDeniedError`, emit an `execution_blocked` record in `approval_audit`, and never run `sideEffectFn`.

## 3. Additional Hardening
- **Localhost & Origin Boundary ([src/proxy.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/proxy.ts)):** `pnpm dev` and `pnpm start` bind `127.0.0.1`. `/api/*` rejects non-localhost `Host` headers (unless listed in `OPENCREWBOT_ALLOWED_HOSTS`) and cross-site/cross-origin browser requests (`Sec-Fetch-Site` / `Origin`).
- **SSRF Defense (`assertSafeUrl`):** Blocks non-HTTP(S) protocols, `localhost`, `.local`, `.internal`, link-local metadata (`169.254.0.0/16`), RFC-1918 private IPs, and DNS resolutions pointing to private/loopback IPv4/IPv6 ranges.
- **Path Traversal Guard (`safeWorkspacePath`):** Ensures spreadsheet/workspace file reads cannot escape `DATA_DIR`.
- **Prompt Injection Defense (`wrapUntrustedContent`):** Wraps fetched web pages, GitHub files, and READMEs inside `<<<UNTRUSTED_DATA>>>` delimiters and flags injection phrases (`ignore previous instructions`, `reveal api_key`, etc.).
