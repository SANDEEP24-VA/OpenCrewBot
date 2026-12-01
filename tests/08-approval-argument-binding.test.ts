import test from "node:test";
import assert from "node:assert/strict";
import { boot } from "@/lib/server/service";
import { listApprovalAudit, listBots } from "@/lib/server/db";
import {
  ApprovalDeniedError,
  ApprovalRequiredError,
  createApprovalRequest,
  decideApproval,
  executeWithApprovalGate,
} from "@/lib/server/approvals";
import { actionFingerprint, canonicalAction, canonicalize, fingerprintFor } from "@/lib/server/action-binding";
import { createGithubIssueGated } from "@/lib/server/integrations/github";
import type { Bot } from "@/lib/shared/types";

const GH = {
  sourceType: "external_write" as const,
  integration: "github",
  toolName: "github_create_issue",
  category: "external_write",
  resource: "octo/hello",
};

test("canonical action is deterministic, key-sorted, order-preserving, and strips credentials", () => {
  const a = canonicalAction({
    sourceType: "external_write",
    integration: "github",
    toolName: "github_create_issue",
    category: "external_write",
    resource: "octo/hello",
    argumentsObj: { title: "t", body: "b", repo: "octo/hello", nested: { z: 1, a: 2, token: "SECRET", list: [3, 1, 2] } },
  });
  const b = canonicalAction({
    sourceType: "external_write",
    integration: "github",
    toolName: "github_create_issue",
    category: "external_write",
    resource: "octo/hello",
    argumentsObj: { repo: "octo/hello", nested: { a: 2, z: 1, list: [3, 1, 2] }, body: "b", title: "t" },
  });
  // key order differs -> same canonical + fingerprint; nested 'token' stripped
  assert.deepEqual(a, b);
  assert.equal(actionFingerprint(a), actionFingerprint(b));
  const nested = (a.arguments as { nested: Record<string, unknown> }).nested;
  assert.ok(!("token" in nested));
  // array order is significant
  assert.notDeepEqual(canonicalize([1, 2, 3]), canonicalize([3, 2, 1]));
  // NaN/Infinity -> null, undefined dropped
  assert.deepEqual(canonicalize({ a: NaN, b: undefined, c: Infinity }), { a: null, c: null });
  // no credentials survive canonicalization
  const json = JSON.stringify(canonicalize({ apiKey: "x", Authorization: "Bearer y", password: "z", body: "ok" }));
  assert.ok(!json.includes("x") || !json.includes("Bearer"));
  assert.ok(!/apiKey|Authorization|password/.test(json));
  assert.ok(json.includes("ok"));
});

test("Phase A: approve action A, execute A permitted exactly once; action B blocked; replay blocked", async () => {
  await boot();
  const bot = (await listBots())[0];
  let sideEffects = 0;
  const sideEffect = async () => {
    sideEffects++;
    return "ran";
  };

  // missing approval -> ApprovalRequiredError, no side effect
  await assert.rejects(
    () => executeWithApprovalGate({ requiresApproval: true, ...GH, botId: bot.id, actionPreview: "create issue", argumentsObj: { repo: "octo/hello", title: "T", body: "B" } }, sideEffect),
    (err: unknown) => err instanceof ApprovalRequiredError,
  );
  assert.equal(sideEffects, 0);

  const approvedAction = { repo: "octo/hello", title: "T", body: "B" };
  const apr = await createApprovalRequest({ ...GH, botId: bot.id, actionPreview: "create issue octo/hello T", argumentsObj: approvedAction, riskLevel: "high" });
  // human-readable preview accurately reflects action; no credentials stored
  assert.ok(apr.actionPreview.includes("octo/hello"));
  assert.ok(!/token|secret|api[_-]?key/i.test(apr.argumentsJson));
  assert.ok(apr.actionFingerprint && /^[0-9a-f]{64}$/.test(apr.actionFingerprint));
  await decideApproval(apr.id, "approved", "owner");

  // approve A, execute A: permitted
  const res = await executeWithApprovalGate({ requiresApproval: true, approvalId: apr.id, ...GH, botId: bot.id, actionPreview: "create issue octo/hello T", argumentsObj: approvedAction }, sideEffect);
  assert.equal(res, "ran");
  assert.equal(sideEffects, 1);

  // replay same approval: blocked, no second side effect
  await assert.rejects(
    () => executeWithApprovalGate({ requiresApproval: true, approvalId: apr.id, ...GH, botId: bot.id, actionPreview: "replay", argumentsObj: approvedAction }, sideEffect),
    ApprovalDeniedError,
  );
  assert.equal(sideEffects, 1);
});

test("Phase A: argument mismatch blocked (changed repo / title / body / operation); GitHub body bound", async () => {
  await boot();
  const bots = await listBots();
  const bot = { ...bots[0], approval: "ask" as const } satisfies Bot;
  const approved = { repo: "octo/hello", title: "T", body: "original body" };

  async function approvedId() {
    const apr = await createApprovalRequest({ ...GH, botId: bot.id, actionPreview: "x", argumentsObj: approved, riskLevel: "high" });
    await decideApproval(apr.id, "approved", "owner");
    return apr.id;
  }

  // changed repository
  let id = await approvedId();
  await assert.rejects(
    () => executeWithApprovalGate({ requiresApproval: true, approvalId: id, ...GH, resource: "octo/OTHER", botId: bot.id, actionPreview: "x", argumentsObj: { ...approved, repo: "octo/OTHER" } }, async () => "x"),
    (e: unknown) => e instanceof ApprovalDeniedError,
  );
  // changed title
  id = await approvedId();
  await assert.rejects(
    () => executeWithApprovalGate({ requiresApproval: true, approvalId: id, ...GH, botId: bot.id, actionPreview: "x", argumentsObj: { ...approved, title: "DIFFERENT" } }, async () => "x"),
    ApprovalDeniedError,
  );
  // changed body
  id = await approvedId();
  await assert.rejects(
    () => executeWithApprovalGate({ requiresApproval: true, approvalId: id, ...GH, botId: bot.id, actionPreview: "x", argumentsObj: { ...approved, body: "tampered body" } }, async () => "x"),
    ApprovalDeniedError,
  );
  // changed operation
  id = await approvedId();
  await assert.rejects(
    () => executeWithApprovalGate({ requiresApproval: true, approvalId: id, ...GH, toolName: "github_delete_repo", botId: bot.id, actionPreview: "x", argumentsObj: approved }, async () => "x"),
    ApprovalDeniedError,
  );

  // GitHub integration binding: approve repo A + title + body, then execute against repo B / different title / different body -> blocked BEFORE any GitHub call (no token needed).
  const ghApr = await createApprovalRequest({
    sourceType: "external_write", integration: "github", toolName: "github_create_issue", category: "external_write",
    resource: "octo/hello", botId: bot.id, actionPreview: "create issue", argumentsObj: { repo: "octo/hello", title: "Hi", body: "hello world" }, riskLevel: "high",
  });
  await decideApproval(ghApr.id, "approved", "owner");

  await assert.rejects(
    () => createGithubIssueGated({ bot, repoRef: "octo/other", title: "Hi", body: "hello world", approvalId: ghApr.id }),
    ApprovalDeniedError,
  );
  await assert.rejects(
    () => createGithubIssueGated({ bot, repoRef: "octo/hello", title: "Changed title", body: "hello world", approvalId: ghApr.id }),
    ApprovalDeniedError,
  );
  await assert.rejects(
    () => createGithubIssueGated({ bot, repoRef: "octo/hello", title: "Hi", body: "changed body", approvalId: ghApr.id }),
    ApprovalDeniedError,
  );

  const audit = await listApprovalAudit();
  assert.ok(audit.some((a) => a.eventType === "execution_blocked_action_mismatch"));
});

test("Phase A: rejected and expired approvals produce zero side effects", async () => {
  await boot();
  const bot = (await listBots())[0];
  let sideEffects = 0;
  const sideEffect = async () => {
    sideEffects++;
  };
  const args = { repo: "octo/hello", title: "T", body: "B" };

  const rejected = await createApprovalRequest({ ...GH, botId: bot.id, actionPreview: "x", argumentsObj: args });
  await decideApproval(rejected.id, "rejected", "owner", "no");
  await assert.rejects(() => executeWithApprovalGate({ requiresApproval: true, approvalId: rejected.id, ...GH, botId: bot.id, actionPreview: "x", argumentsObj: args }, sideEffect), ApprovalDeniedError);
  assert.equal(sideEffects, 0);

  const expired = await createApprovalRequest({ ...GH, botId: bot.id, actionPreview: "x", argumentsObj: args, ttlMs: -1000 });
  await decideApproval(expired.id, "approved", "owner").catch(() => {});
  await assert.rejects(() => executeWithApprovalGate({ requiresApproval: true, approvalId: expired.id, ...GH, botId: bot.id, actionPreview: "x", argumentsObj: args }, sideEffect), ApprovalDeniedError);
  assert.equal(sideEffects, 0);
});

test("Phase A: concurrent execution attempts -> at most one successful execution", async () => {
  await boot();
  const bot = (await listBots())[0];
  const args = { repo: "octo/hello", title: "T", body: "B" };
  const apr = await createApprovalRequest({ ...GH, botId: bot.id, actionPreview: "x", argumentsObj: args, riskLevel: "high" });
  await decideApproval(apr.id, "approved", "owner");

  let sideEffects = 0;
  const attempt = () =>
    executeWithApprovalGate({ requiresApproval: true, approvalId: apr.id, ...GH, botId: bot.id, actionPreview: "x", argumentsObj: args }, async () => {
      await new Promise((r) => setTimeout(r, 10));
      sideEffects++;
      return "ok";
    }).then(() => "ok").catch(() => "blocked");

  const results = await Promise.all([attempt(), attempt(), attempt(), attempt()]);
  const succeeded = results.filter((r) => r === "ok").length;
  assert.equal(succeeded, 1, `exactly one concurrent claim must win, got ${results.join(",")}`);
  assert.equal(sideEffects, 1);
});

test("fingerprintFor returns stable canonical + sha256", () => {
  const f1 = fingerprintFor({ sourceType: "external_write", toolName: "t", category: "external_write", argumentsObj: { b: 2, a: 1 } });
  const f2 = fingerprintFor({ sourceType: "external_write", toolName: "t", category: "external_write", argumentsObj: { a: 1, b: 2 } });
  assert.equal(f1.fingerprint, f2.fingerprint);
  assert.equal(f1.canonical, f2.canonical);
  assert.match(f1.fingerprint, /^[0-9a-f]{64}$/);
});
