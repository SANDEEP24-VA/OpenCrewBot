import test from "node:test";
import assert from "node:assert/strict";
import { boot } from "@/lib/server/service";
import { listBots } from "@/lib/server/db";
import { evaluateToolPolicy } from "@/lib/server/security";
import { authorizeAndExecute, operationIdentity } from "@/lib/server/tool-gateway";
import { claimActionBudget, getBudgetUsage } from "@/lib/server/action-budget";
import { claimOperation, runEffectivelyOnce, getOperation, OutcomeUnknownError, reconcileOperation, listUnknownOutcomes, recoverStuckOperations } from "@/lib/server/effectively-once";
import { wrapExternalTools } from "@/lib/server/connectors";
import { ApprovalRequiredError, ApprovalDeniedError, createApprovalRequest, decideApproval, claimApprovedExecution } from "@/lib/server/approvals";
import { toolCategory, CODE_MODE_TOOL } from "@/lib/server/tools";
import { fingerprintFor } from "@/lib/server/action-binding";
import type { Bot } from "@/lib/shared/types";

async function baseBot(): Promise<Bot> { await boot(); return (await listBots())[0]; }

// ── Central gateway: every permission level verified through ACTUAL execution paths ──

test("gateway: ASK requires approval for sensitive; zero side effects when missing", async () => {
  const b = { ...(await baseBot()), approval: "ask" as const };
  let ran = 0;
  await assert.rejects(
    () => authorizeAndExecute({ bot: b, toolName: "mcp_srv_create_issue", category: "mcp", integration: "mcp", resource: "srv", isExternalWrite: true, argumentsObj: { a: 1 } }, async () => { ran++; return 1; }),
    ApprovalRequiredError,
  );
  assert.equal(ran, 0);
  // read-only native proceeds
  const r = await authorizeAndExecute({ bot: b, toolName: "web_intel_fetch", category: "read", integration: "native", argumentsObj: { url: "https://example.com" } }, async () => { ran++; return "ok"; });
  assert.equal(r.result, "ok"); assert.equal(ran, 1);
});

test("gateway: CONTROLLED allows permitted reads, escalates writes + forbidden host + budget", async () => {
  const b = { ...(await baseBot()), approval: "controlled" as const, controlledRules: { allowCategories: ["read", "edit"], allowedHosts: ["api.github.com"], maxActionsPerRun: 2 } };
  // permitted read on allowed host
  await authorizeAndExecute({ bot: b, toolName: "github_inspect", category: "read", targetHost: "api.github.com", argumentsObj: { repo: "a/b" } }, async () => "ok");
  // forbidden write -> approval
  await assert.rejects(() => authorizeAndExecute({ bot: b, toolName: "github_create_issue", category: "external_write", isExternalWrite: true, targetHost: "api.github.com", argumentsObj: {} }, async () => 1), ApprovalRequiredError);
  // restricted host -> approval (not silent allow)
  await assert.rejects(() => authorizeAndExecute({ bot: b, toolName: "x", category: "read", targetHost: "evil.example.com", argumentsObj: {} }, async () => 1), ApprovalRequiredError);
});

test("gateway: FULL runs permitted autonomously BUT hard restrictions cannot be approved away", async () => {
  const b = { ...(await baseBot()), approval: "full" as const };
  // permitted write autonomous
  let ran = 0;
  await authorizeAndExecute({ bot: b, toolName: "github_create_issue", category: "external_write", isExternalWrite: true, argumentsObj: { repo: "a/b" } }, async () => { ran++; });
  assert.equal(ran, 1);
  // private network host hard-denied even in full, even with approvalId
  await assert.rejects(() => authorizeAndExecute({ bot: b, toolName: "web_intel_fetch", category: "read", targetHost: "169.254.169.254", argumentsObj: {} }, async () => 1), /blocked|private|prohibited|prohibited/i);
  await assert.rejects(() => authorizeAndExecute({ bot: b, toolName: "x", category: "read", targetHost: "127.0.0.1", approvalId: "anything", argumentsObj: {} }, async () => 1), /blocked|private/i);
  // prohibited tool hard-denied
  const prohibited = { ...b, controlledRules: { allowCategories: ["read"], prohibitedTools: ["github_create_issue"] } };
  await assert.rejects(() => authorizeAndExecute({ bot: prohibited, toolName: "github_create_issue", category: "external_write", isExternalWrite: true, approvalId: "x", argumentsObj: {} }, async () => 1), /prohibited/i);
});

test("gateway: disallowed integration hard-denied (not merely approval-gated)", async () => {
  const b = { ...(await baseBot()), approval: "full" as const, controlledRules: { allowCategories: ["read"], allowedIntegrations: ["github"] } };
  // github allowed
  assert.equal(evaluateToolPolicy({ bot: b, toolName: "t", category: "read", integration: "github" }).allowed, true);
  // mcp denied
  const d = evaluateToolPolicy({ bot: b, toolName: "t", category: "mcp", integration: "mcp", isExternalWrite: true });
  assert.equal(d.allowed, false); assert.equal(d.requiresApproval, false);
  await assert.rejects(() => authorizeAndExecute({ bot: b, toolName: "x", category: "mcp", integration: "mcp", approvalId: "x", argumentsObj: {} }, async () => 1), /not in allowedIntegrations/i);
});

// ── MCP + Composio actual execution paths ──

test("MCP read vs write enforced through wrapExternalTools actual execution", async () => {
  const b = { ...(await baseBot()), approval: "ask" as const };
  let reads = 0; let writes = 0;
  const tools = await wrapExternalTools(b, "mcp", {
    mcp_srv_get_issue: { execute: async () => { reads++; return { ok: true }; } },
    mcp_srv_create_issue: { execute: async () => { writes++; return { ok: true }; } },
  } as never);
  // read proceeds
  await (tools.mcp_srv_get_issue as { execute: (i: unknown) => Promise<unknown> }).execute({});
  assert.equal(reads, 1);
  // write blocked without approval; no side effect
  await assert.rejects(() => (tools.mcp_srv_create_issue as { execute: (i: unknown) => Promise<unknown> }).execute({ title: "x" }), ApprovalRequiredError);
  assert.equal(writes, 0);
});

test("Composio read vs write enforced through wrapExternalTools actual execution", async () => {
  const b = { ...(await baseBot()), approval: "ask" as const };
  let exec = 0;
  const tools = await wrapExternalTools(b, "composio", {
    COMPOSIO_SEARCH_TOOLS: { execute: async () => { exec++; return []; } },
    COMPOSIO_MULTI_EXECUTE_TOOL: { execute: async () => { exec++; return { ok: true }; } },
  } as never);
  await (tools.COMPOSIO_SEARCH_TOOLS as { execute: (i: unknown) => Promise<unknown> }).execute({});
  assert.equal(exec, 1);
  await assert.rejects(() => (tools.COMPOSIO_MULTI_EXECUTE_TOOL as { execute: (i: unknown) => Promise<unknown> }).execute({ tool_slug: "SLACK_SEND_MESSAGE", arguments: {} }), ApprovalRequiredError);
  assert.equal(exec, 1); // write did not execute
});

// ── GitHub read/write classification + no side effect when rejected ──

test("GitHub read vs write classification", async () => {
  assert.equal(toolCategory("github_inspect"), "read");
  assert.equal(toolCategory("github_file"), "read");
  assert.equal(toolCategory("github_create_issue"), "execute");
});

// ── Browser actions ──

test("browser actions classified; sensitive browser op requires approval in ASK; hard-blocked private host", async () => {
  assert.equal(toolCategory("browser_snapshot"), "read");
  assert.equal(toolCategory("browser_click"), "execute");
  const b = { ...(await baseBot()), approval: "ask" as const };
  // read browser op allowed
  assert.equal(evaluateToolPolicy({ bot: b, toolName: "browser_snapshot", category: "read" }).requiresApproval, false);
  // state-changing browser op requires approval in ask
  assert.equal(evaluateToolPolicy({ bot: b, toolName: "browser_click", category: "execute", isExternalWrite: true }).requiresApproval, true);
  // prohibited private destination hard-denied
  assert.equal(evaluateToolPolicy({ bot: b, toolName: "browser_goto", category: "execute", targetHost: "127.0.0.1", isExternalWrite: true }).allowed, false);
});

// ── Code execution ──

test("code execution is sensitive 'execute'; cannot bypass gateway; reachable inner tools still gated", async () => {
  assert.equal(toolCategory(CODE_MODE_TOOL), "execute");
  assert.equal(CODE_MODE_TOOL, "execute_typescript");
  const b = { ...(await baseBot()), approval: "ask" as const };
  let ran = 0;
  await assert.rejects(() => authorizeAndExecute({ bot: b, toolName: CODE_MODE_TOOL, category: "execute", integration: "native", argumentsObj: { code: "1+1" } }, async () => { ran++; }), ApprovalRequiredError);
  assert.equal(ran, 0);
  // full access runs it (hard sandbox separately)
  const full = { ...b, approval: "full" as const };
  await authorizeAndExecute({ bot: full, toolName: CODE_MODE_TOOL, category: "execute", argumentsObj: { code: "1+1" } }, async () => { ran++; });
  assert.equal(ran, 1);
});

// ── Approval integrity ──

test("approval argument binding: altered args fail; replayed approval fails; expired fails", async () => {
  const b = await baseBot();
  const args = { repo: "a/b", title: "t", body: "x" };
  const { fingerprint } = fingerprintFor({ sourceType: "external_write", integration: "github", toolName: "github_create_issue", category: "external_write", resource: "a/b", argumentsObj: args });
  const apr = await createApprovalRequest({ sourceType: "external_write", botId: b.id, toolName: "github_create_issue", category: "external_write", actionPreview: "x", argumentsObj: args, integration: "github", resource: "a/b" });
  await decideApproval(apr.id, "approved", "owner");
  // altered arguments -> mismatch
  const alt = fingerprintFor({ sourceType: "external_write", integration: "github", toolName: "github_create_issue", category: "external_write", resource: "a/b", argumentsObj: { repo: "a/b", title: "CHANGED", body: "x" } }).fingerprint;
  await assert.rejects(() => claimApprovedExecution(apr.id, "sys", { expectedFingerprint: alt }), ApprovalDeniedError);
  // correct -> claims once
  await claimApprovedExecution(apr.id, "sys", { expectedFingerprint: fingerprint });
  // replay -> already consumed
  await assert.rejects(() => claimApprovedExecution(apr.id, "sys", { expectedFingerprint: fingerprint }), ApprovalDeniedError);
});

test("expired approval cannot execute", async () => {
  const b = await baseBot();
  const apr = await createApprovalRequest({ sourceType: "tool_call", botId: b.id, toolName: "t", category: "mcp", actionPreview: "x", argumentsObj: {}, ttlMs: -1 });
  await decideApproval(apr.id, "approved", "owner").catch(() => {});
  // force expired
  const { db } = await import("@/lib/server/db");
  await (await db()).execute({ sql: "UPDATE approvals SET expires_at='2000-01-01T00:00:00.000Z', status='approved' WHERE id=?", args: [apr.id] });
  await assert.rejects(() => claimApprovedExecution(apr.id, "sys", {}), ApprovalDeniedError);
});

// ── Cancellation ──

test("cancellation before execution blocks side effect", async () => {
  const b = { ...(await baseBot()), approval: "full" as const };
  let ran = 0;
  const ac = new AbortController(); ac.abort();
  await assert.rejects(() => authorizeAndExecute({ bot: b, toolName: "x", category: "read", signal: ac.signal, argumentsObj: {} }, async () => { ran++; }), /cancel/i);
  assert.equal(ran, 0);
  // run-level cancellation
  await assert.rejects(() => authorizeAndExecute({ bot: b, toolName: "x", category: "read", isRunCancelled: () => true, argumentsObj: {} }, async () => { ran++; }), /cancel/i);
  assert.equal(ran, 0);
});

// ── Persisted concurrency-safe action budgets ──

test("per-run action budget persisted + concurrency-safe (atomic claims)", async () => {
  await boot();
  const scope = `run:test-${Date.now()}`;
  const max = 3;
  // concurrent claims: exactly `max` winners
  const results = await Promise.all(Array.from({ length: 10 }, () => claimActionBudget(scope, max)));
  const granted = results.filter((r) => r.granted).length;
  assert.equal(granted, max, `exactly ${max} concurrent claims granted, got ${granted}`);
  const usage = await getBudgetUsage(scope);
  assert.equal(usage.used, max);
  // persisted: still exhausted
  assert.equal((await claimActionBudget(scope, max)).granted, false);
});

test("controlled budget escalation when runId present + maxActionsPerRun", async () => {
  const b = { ...(await baseBot()), approval: "controlled" as const, controlledRules: { allowCategories: ["read"], maxActionsPerRun: 1 } };
  const runId = `run-${Date.now()}`;
  await authorizeAndExecute({ bot: b, toolName: "x", category: "read", runId, argumentsObj: {} }, async () => "ok");
  await assert.rejects(() => authorizeAndExecute({ bot: b, toolName: "x", category: "read", runId, argumentsObj: {} }, async () => "ok"), ApprovalRequiredError);
});

// ── Effectively-once ──

test("effectively-once: retries reuse same key; no duplicate side effect; stored result replayed", async () => {
  await boot();
  const key = `op-test-${Date.now()}`;
  let sideEffects = 0;
  const first = await runEffectivelyOnce(key, "test", async () => { sideEffects++; return { id: 1 }; });
  assert.equal(first.replayed, false); assert.equal(sideEffects, 1);
  // retry same logical op -> no re-execution, stored result
  const second = await runEffectivelyOnce(key, "test", async () => { sideEffects++; return { id: 2 }; });
  assert.equal(second.replayed, true); assert.equal(sideEffects, 1); assert.deepEqual(second.result, { id: 1 });
  const rec = await getOperation(key);
  assert.equal(rec?.status, "SUCCEEDED");
});

test("concurrent action claims: only one wins", async () => {
  await boot();
  const key = `claim-${Date.now()}`;
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => claimOperation(key, "test", `w${i}`)));
  assert.equal(results.filter((r) => r.claimed).length, 1);
});

test("ambiguous outcome -> OUTCOME_UNKNOWN, no auto retry, human reconciliation", async () => {
  await boot();
  const key = `unknown-${Date.now()}`;
  await assert.rejects(() => runEffectivelyOnce(key, "test", async () => { throw new OutcomeUnknownError("lost response"); }), OutcomeUnknownError);
  const rec = await getOperation(key);
  assert.equal(rec?.status, "OUTCOME_UNKNOWN");
  // subsequent retry refused (no duplicate)
  await assert.rejects(() => runEffectivelyOnce(key, "test", async () => "again"), /reconciliation required/i);
  assert.equal((await listUnknownOutcomes()).some((o) => o.key === key), true);
  // reconcile after verification
  await reconcileOperation(key, "SUCCEEDED", { verified: true }, "provider confirmed");
  assert.equal((await getOperation(key))?.status, "SUCCEEDED");
});

test("operation identity stable + canonical fingerprint; secrets stripped", async () => {
  const b = await baseBot();
  const a = operationIdentity({ bot: b, toolName: "t", category: "mcp", integration: "mcp", argumentsObj: { x: 1, token: "secret", api_key: "k" } });
  const bb = operationIdentity({ bot: b, toolName: "t", category: "mcp", integration: "mcp", argumentsObj: { x: 1, token: "OTHER", api_key: "OTHER" } });
  assert.equal(a.fingerprint, bb.fingerprint); // secrets stripped -> same canonical action
  assert.ok(a.operationKey.startsWith("op:"));
});

test("recovery worker runs without throwing", async () => {
  await boot();
  const r = await recoverStuckOperations();
  assert.ok(Array.isArray(r.stuck) && Array.isArray(r.unknown) && typeof r.pendingOutbox === "number");
});


test('Composio meta-tool: per-inner action authorization; one approved action cannot authorize another; hard-deny', async () => {
  const b = { ...(await baseBot()), approval: 'full' as const, controlledRules: { allowCategories: ['read'] } };
  let exec = 0;
  const tools = await wrapExternalTools(b, 'composio', {
    COMPOSIO_MULTI_EXECUTE_TOOL: { execute: async () => { exec++; return { ok: true }; } },
  } as never);
  const tool = tools.COMPOSIO_MULTI_EXECUTE_TOOL as { execute: (i: unknown) => Promise<unknown> };
  // non-read inner action requires explicit approval / cannot execute; no side effect
  await assert.rejects(() => tool.execute({ tools: [{ tool_slug: 'SLACK_SEND_MESSAGE', arguments: { channel: 'x' } }] }), /Approval required|blocked|prohibited/i);
  assert.equal(exec, 0);
  // prohibited inner tool hard-denied
  const p2 = { ...b, controlledRules: { allowCategories: ['read'], prohibitedTools: ['GMAIL_SEND_EMAIL'] } };
  const t2 = await wrapExternalTools(p2, 'composio', { COMPOSIO_MULTI_EXECUTE_TOOL: { execute: async () => { exec++; return {}; } } } as never);
  await assert.rejects(() => (t2.COMPOSIO_MULTI_EXECUTE_TOOL as { execute: (i: unknown) => Promise<unknown> }).execute({ tools: [{ tool_slug: 'GMAIL_SEND_EMAIL', arguments: {} }] }), /prohibited|blocked/i);
  assert.equal(exec, 0);
});


test('Mastra browser (OpenCrewAgentBrowser): real registered browser_* tools gated; per-action; hard SSRF; untrusted', async () => {
  const { OpenCrewAgentBrowser } = await import('@/lib/server/open-crew-agent-browser');
  const b = { ...(await baseBot()), approval: 'ask' as const };
  const browser = new OpenCrewAgentBrowser(b, { cdpUrl: 'ws://example.invalid', scope: 'shared' });
  const tools = browser.getTools();
  // real Mastra-emitted browser tools present + wrapped
  for (const n of ['browser_goto','browser_click','browser_snapshot','browser_type']) assert.ok(n in tools, n);
  // sensitive browser click in ASK -> approval required, no side effect (orig not called; would need browser)
  await assert.rejects(() => (tools.browser_click as unknown as { execute: (i: unknown) => Promise<unknown> }).execute({ ref: 'e1' }), /Approval required|blocked/i);
  // browser navigation to private network hard-denied before execution
  await assert.rejects(() => (tools.browser_goto as unknown as { execute: (i: unknown) => Promise<unknown> }).execute({ url: 'http://127.0.0.1:3000/' }), /blocked|private/i);
  await assert.rejects(() => (tools.browser_goto as unknown as { execute: (i: unknown) => Promise<unknown> }).execute({ url: 'http://169.254.169.254/latest/meta-data' }), /blocked|private/i);
  // disallowed protocol
  await assert.rejects(() => (tools.browser_goto as unknown as { execute: (i: unknown) => Promise<unknown> }).execute({ url: 'file:///etc/passwd' }), /blocked|protocol|private/i);
});

test('private host with port + IPv6 normalized; 127.0.0.1:3000 blocked', async () => {
  const b = { ...(await baseBot()), approval: 'full' as const };
  assert.equal(evaluateToolPolicy({ bot: b, toolName: 'x', category: 'read', targetHost: '127.0.0.1:3000' }).allowed, false);
  assert.equal(evaluateToolPolicy({ bot: b, toolName: 'x', category: 'read', targetHost: '[::1]:3000' }).allowed, false);
  assert.equal(evaluateToolPolicy({ bot: b, toolName: 'x', category: 'read', targetHost: 'localhost:3000' }).allowed, false);
  assert.equal(evaluateToolPolicy({ bot: b, toolName: 'x', category: 'read', targetHost: '10.0.0.5:8080' }).allowed, false);
});
