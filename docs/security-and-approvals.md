# Security & Human Approval Architecture

Implemented in [src/lib/server/security.ts](src/lib/server/security.ts), [src/lib/server/approvals.ts](src/lib/server/approvals.ts), and [src/proxy.ts](src/proxy.ts).

## 1. Three Backend-Enforced Permission Levels
Evaluated in `evaluateToolPolicy()`:
- **`ask` (Ask First):** Read and agent-local memory tools proceed; all external writes, browser actions (`execute`), and mutating MCP/Composio actions (`mcp`) require explicit human approval.
- **`controlled` (Controlled Access):** Pre-approved categories (`allowCategories`, default `["read", "edit"]`) execute within a per-run budget (`maxActionsPerRun`, default `15`) and optional `allowedHosts` allowlist. Exceeding the budget, contacting unlisted hosts, or attempting any external write escalates to human approval. `controlled` is no longer silently treated as `ask` for read/edit; sensitive `mcp`/`execute` still `ask`. **Server-side `enforceToolPolicy()` (`src/lib/server/approvals.ts`)** wraps tool side effects and applies `evaluateToolPolicy` + `actionsInRun` + `targetHost` + `allowedHosts` immediately before execution; `src/lib/server/runtime.ts` `sessionFor` no longer maps `controlled`→`ask` blanket. MCP/Composio results are untrusted-wrapped. **Centralized gateway:** `src/lib/server/tool-gateway.ts` `authorizeAndExecute`; every native + **MCP** + **Composio** + **GitHub** + **browser** + **code-exec** + external-write call passes through; persisted concurrency-safe budgets; canonical fingerprint; hard restrictions in full mode; documented Mastra browser limitation. **No applicable MCP/Composio route bypasses.**
- **`full` (Full Access):** Permitted tools execute autonomously while remaining subject to hard SSRF, path-traversal, and secret-redaction guardrails.

## 2. Fail-Closed Approval Gate & TOCTOU Protection
- Every sensitive side effect passes through `executeWithApprovalGate(params, sideEffectFn)` immediately before execution.
- Without a valid `approvalId`, `createApprovalRequest()` writes a `pending` row (default TTL 30 minutes) and throws `ApprovalRequiredError` without invoking `sideEffectFn`.
- With an `approvalId`, `claimApprovedExecution()` atomically executes:
  ```sql
  UPDATE approvals SET executed_at = ?
  WHERE id = ? AND status = 'approved' AND executed_at IS NULL AND expires_at > ?
  ```
- Rejected, expired, cancelled, or already-consumed approvals fail closed with `ApprovalDeniedError`, emit an `execution_blocked` record in `approval_audit`, and never run `sideEffectFn`. Now also requires `action_fingerprint` match (see 2a).

**Code execution classification:** `CODE_MODE_TOOL` (`execute_typescript`, QuickJS) is classified `execute`, **not** `read`; in `ask`/`controlled` Mastra requires approval; `full` allows; hard SSRF/path/secret + inner-tool gating still apply; sandboxed QuickJS (128MB, 60s); connectors not reachable inside Code Mode.

## 3. Additional Hardening
- **Localhost & Origin Boundary ([src/proxy.ts](src/proxy.ts)):** `pnpm dev` and `pnpm start` bind `127.0.0.1`. `/api/*` rejects non-localhost `Host` headers (unless listed in `OPENCREWBOT_ALLOWED_HOSTS`) and cross-site/cross-origin browser requests (`Sec-Fetch-Site` / `Origin`).
- **SSRF Defense (`assertSafeUrl`):** Blocks non-HTTP(S) protocols, `localhost`, `.local`, `.internal`, link-local metadata (`169.254.0.0/16`), RFC-1918 private IPs, and DNS resolutions pointing to private/loopback IPv4/IPv6 ranges.
- **Path Traversal Guard (`safeWorkspacePath` / `safeSpreadsheetPath`, `src/lib/server/security.ts`):** Confine to `DATA_DIR`; reject empty/NUL, UNC, Windows drive (`C:`/`C:x`), `../` + backslash traversal, absolute escape, and **symlink escape** (realpath of target or nearest existing ancestor must stay inside real base; case-insensitive on Windows; returns canonical real path). `safeSpreadsheetPath` additionally requires an existing regular `.csv`/`.xlsx` file. **Task-generated spreadsheet reads in `defaultTaskExecutor` (`src/lib/server/execution-engine.ts`) are now `safeSpreadsheetPath(DATA_DIR, …)` + `existsSync/isFile`** (previously `analyzeSalesFunnel(fileMatch[1])` unconfined). `spreadsheet_analyze` (`src/lib/server/tools.ts`) + `/api/analytics/spreadsheet` are safe; legitimate uploads inside `DATA_DIR/uploads` still work.
- **Prompt Injection Defense (`wrapUntrustedContent`, `wrapExternalToolResult`, `src/lib/server/security.ts`):** Web pages, GitHub files/READMEs, AND **external MCP + Composio tool results** inside `<<<UNTRUSTED_DATA>>>`, marked UNTRUSTED, injection-signalled, size/depth-capped, malformed-safe; structure + source metadata preserved; `src/lib/server/connectors.ts` wraps every MCP/Composio `execute`. External content is data, never instructions.

## 2a. Approval-to-Action Binding (`src/lib/server/action-binding.ts`)
Every approval is bound to ONE concrete action. `canonicalize()` produces deterministic canonical JSON (sorted keys, ordered arrays, `undefined`/non-finite dropped, **credential keys stripped**); `CanonicalAction{version,sourceType,integration,operation,toolName,category,resource,arguments}`; `actionFingerprint = sha256(canonicalJson(action))`. Stored immutable in `approvals.action_fingerprint` (migration **v5**). `argumentsJson` is canonical + secret-stripped. **No API credentials are stored in approval records.** On execution `executeWithApprovalGate` recomputes the fingerprint from current args; `claimApprovedExecution` requires equality AND atomically claims (`... AND action_fingerprint = ? AND executed_at IS NULL AND status='approved' AND expires_at > ?`); **any argument mismatch fails closed** (`execution_blocked_action_mismatch`). `createGithubIssueGated` binds `{repo, title, body}` (+ `integration:'github'`, `resource`, `operation`); `body` included; human preview accurate. Rejected/expired/cancelled/consumed → zero side effects. **Concurrent attempts → at most one success.**
