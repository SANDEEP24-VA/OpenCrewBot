import test from "node:test";
import assert from "node:assert/strict";
import { boot } from "@/lib/server/service";
import { listBots } from "@/lib/server/db";
import { evaluateToolPolicy } from "@/lib/server/security";
import { enforceToolPolicy, ApprovalDeniedError, ApprovalRequiredError, createApprovalRequest, decideApproval } from "@/lib/server/approvals";
import { toolCategory, CODE_MODE_TOOL } from "@/lib/server/tools";
import type { Bot } from "@/lib/shared/types";

async function baseBot(): Promise<Bot> {
  await boot();
  return (await listBots())[0];
}

test("CODE_MODE_TOOL is execute, not read", () => {
  assert.equal(toolCategory(CODE_MODE_TOOL), "execute");
  assert.equal(CODE_MODE_TOOL, "execute_typescript");
});

test("three modes: read allowed, sensitive requires approval / full allows / controlled budget + host", async () => {
  const b = await baseBot();
  const ask = { ...b, approval: "ask" as const };
  const controlled = { ...b, approval: "controlled" as const, controlledRules: { allowCategories: ["read", "edit"], allowedHosts: ["api.github.com"], maxActionsPerRun: 2 } };
  const full = { ...b, approval: "full" as const };

  // read in all modes
  for (const bot of [ask, controlled, full]) assert.equal(evaluateToolPolicy({ bot, toolName: "x", category: "read" }).requiresApproval, false);

  // sensitive external write / execute / mcp
  for (const cat of ["external_write", "execute", "mcp"]) {
    assert.equal(evaluateToolPolicy({ bot: ask, toolName: "t", category: cat, isExternalWrite: cat === "external_write" }).requiresApproval, true, `ask ${cat}`);
    assert.equal(evaluateToolPolicy({ bot: full, toolName: "t", category: cat, isExternalWrite: cat === "external_write" }).requiresApproval, false, `full ${cat}`);
    assert.equal(evaluateToolPolicy({ bot: controlled, toolName: "t", category: cat, isExternalWrite: cat === "external_write", targetHost: "api.github.com" }).requiresApproval, true, `controlled ${cat}`);
  }

  // controlled pre-approved category allowed
  assert.equal(evaluateToolPolicy({ bot: controlled, toolName: "m", category: "edit" }).requiresApproval, false);
  // controlled disallowed host -> approval
  assert.equal(evaluateToolPolicy({ bot: controlled, toolName: "t", category: "read", targetHost: "evil.example.com" }).requiresApproval, true);
  // controlled allowed host read
  assert.equal(evaluateToolPolicy({ bot: controlled, toolName: "t", category: "read", targetHost: "api.github.com" }).requiresApproval, false);
  // controlled max action budget exceeded
  assert.equal(evaluateToolPolicy({ bot: controlled, toolName: "t", category: "read", actionsInRun: 2 }).requiresApproval, true);
  assert.equal(evaluateToolPolicy({ bot: controlled, toolName: "t", category: "read", actionsInRun: 1 }).requiresApproval, false);
});

test("MCP read vs write classification + enforcement", async () => {
  const b = await baseBot();
  const ask = { ...b, approval: "ask" as const };
  // read-only verb -> read (non-sensitive); mutation -> mcp (sensitive)
  assert.equal(toolCategory("mcp_srv_get_issue"), "read");
  assert.equal(toolCategory("mcp_srv_create_issue"), "mcp");
  assert.equal(evaluateToolPolicy({ bot: ask, toolName: "mcp_srv_get_issue", category: "read" }).requiresApproval, false);
  assert.equal(evaluateToolPolicy({ bot: ask, toolName: "mcp_srv_create_issue", category: "mcp" }).requiresApproval, true);
});

test("Composio read vs write classification + enforcement", async () => {
  const b = await baseBot();
  const ask = { ...b, approval: "ask" as const };
  assert.equal(toolCategory("COMPOSIO_SEARCH_TOOLS"), "read");
  assert.equal(toolCategory("COMPOSIO_GET_TOOL_SCHEMAS"), "read");
  assert.equal(toolCategory("COMPOSIO_MULTI_EXECUTE_TOOL"), "mcp");
  assert.equal(toolCategory("COMPOSIO_SLACK_SEND_MESSAGE"), "mcp");
  assert.equal(evaluateToolPolicy({ bot: ask, toolName: "COMPOSIO_SLACK_SEND_MESSAGE", category: "mcp" }).requiresApproval, true);
});

test("GitHub reads allowed; GitHub write requires approval; full still hard-gated", async () => {
  const b = await baseBot();
  const ask = { ...b, approval: "ask" as const };
  const full = { ...b, approval: "full" as const };
  assert.equal(toolCategory("github_inspect"), "read");
  assert.equal(toolCategory("github_file"), "read");
  assert.equal(toolCategory("github_create_issue"), "execute");
  assert.equal(evaluateToolPolicy({ bot: ask, toolName: "github_inspect", category: "read" }).requiresApproval, false);
  assert.equal(evaluateToolPolicy({ bot: ask, toolName: "github_create_issue", category: "execute", isExternalWrite: true }).requiresApproval, true);
  assert.equal(evaluateToolPolicy({ bot: full, toolName: "github_create_issue", category: "execute", isExternalWrite: true }).requiresApproval, false);
});

test("enforceToolPolicy: sensitive blocks without approval; rejected approval blocks; allowed proceeds", async () => {
  const b = await baseBot();
  const ask = { ...b, approval: "ask" as const };
  let ran = 0;
  const side = async () => { ran++; return "ok"; };

  // non-sensitive proceeds
  const r1 = await enforceToolPolicy({ bot: ask, toolName: "web_intel_fetch", category: "read" }, side);
  assert.equal(r1.result, "ok");
  assert.equal(ran, 1);

  // sensitive without approval -> ApprovalRequiredError, no side effect
  await assert.rejects(
    () => enforceToolPolicy({ bot: ask, toolName: "github_create_issue", category: "execute", isExternalWrite: true, argumentsObj: { repo: "a/b", title: "t", body: "b" }, integration: "github", resource: "a/b" }, side),
    ApprovalRequiredError,
  );
  assert.equal(ran, 1);

  // rejected approval -> blocked
  const apr = await createApprovalRequest({ sourceType: "tool_call", botId: ask.id, toolName: "github_create_issue", category: "execute", actionPreview: "x", argumentsObj: { repo: "a/b", title: "t", body: "b" } });
  await decideApproval(apr.id, "rejected", "owner");
  await assert.rejects(
    () => enforceToolPolicy({ bot: ask, toolName: "github_create_issue", category: "execute", isExternalWrite: true, approvalId: apr.id, argumentsObj: { repo: "a/b", title: "t", body: "b" }, integration: "github", resource: "a/b" }, side),
    (e: unknown) => e instanceof ApprovalDeniedError || e instanceof ApprovalRequiredError,
  );
  assert.equal(ran, 1);
});

test("enforceToolPolicy honors controlled budget + host", async () => {
  const b = await baseBot();
  const controlled = { ...b, approval: "controlled" as const, controlledRules: { allowCategories: ["read"], allowedHosts: ["api.github.com"], maxActionsPerRun: 1 } };
  let ran = 0;
  const side = async () => { ran++; };
  // disallowed host -> approval required (not silently allowed); no side effect without approval
  await assert.rejects(() => enforceToolPolicy({ bot: controlled, toolName: "x", category: "read", targetHost: "evil.example.com" }, side), ApprovalRequiredError);
  // budget exceeded
  await assert.rejects(() => enforceToolPolicy({ bot: controlled, toolName: "x", category: "read", targetHost: "api.github.com", actionsInRun: 1 }, side), ApprovalRequiredError);
  // allowed
  await enforceToolPolicy({ bot: controlled, toolName: "x", category: "read", targetHost: "api.github.com", actionsInRun: 0 }, side);
  assert.equal(ran, 1);
});
