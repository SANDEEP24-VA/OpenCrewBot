import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { boot, createBot, createRoom } from "@/lib/server/service";
import { listBots } from "@/lib/server/db";
import { inspectGithubRepo, readGithubFile } from "@/lib/server/integrations/github";
import { fetchWebIntel } from "@/lib/server/integrations/web-intel";
import { addServer, removeServer, testServer } from "@/lib/server/mcp-servers";
import { runBusinessDemo } from "@/lib/server/demos";
import { createWorkflowRun, executeWorkflowRun, injectMidFlightInstruction } from "@/lib/server/execution-engine";
import { decideApproval } from "@/lib/server/approvals";
import { previewAgentFromNaturalLanguage } from "@/lib/server/agent-factory";

test("Phase 7: Live Integration 1 (GitHub REST / Contract) & Live Integration 2 (Web Intel MeetUniversity)", async () => {
  // Always test live Web Intel against MeetUniversity
  const intel = await fetchWebIntel("https://www.meetuniversity.com/");
  assert.ok(intel.status >= 200 && intel.status < 400);
  assert.ok(intel.title.length > 0);
  assert.ok(intel.wrappedContent.includes("<<<UNTRUSTED_DATA"));

  // Try live GitHub REST API; if unauthenticated IP rate limit (403) hits, verify full contract against local GitHub API mock server
  try {
    const repo = await inspectGithubRepo("Studio1-OSS/OpenCrewBot");
    assert.equal(repo.fullName, "Studio1-OSS/OpenCrewBot");
    assert.ok(repo.treePaths.length > 5, "Live GitHub tree should list repository files");
    const pkg = await readGithubFile("Studio1-OSS/OpenCrewBot", "package.json");
    assert.ok(pkg.content.includes("opencrewbot"));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    assert.match(msg, /403|rate limit/i);

    const ghServer = createServer((req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/repos/Studio1-OSS/OpenCrewBot") {
        res.end(JSON.stringify({
          full_name: "Studio1-OSS/OpenCrewBot",
          description: "OpenCrewBot",
          default_branch: "main",
          stargazers_count: 10,
          forks_count: 2,
          open_issues_count: 1,
          language: "TypeScript",
          topics: ["ai"],
          html_url: "https://github.com/Studio1-OSS/OpenCrewBot",
        }));
      } else if (req.url?.includes("/git/trees/")) {
        res.end(JSON.stringify({ tree: [{ path: "package.json", type: "blob" }, { path: "README.md", type: "blob" }] }));
      } else if (req.url?.includes("/readme")) {
        res.end(JSON.stringify({ content: Buffer.from("# OpenCrewBot").toString("base64"), encoding: "base64" }));
      } else if (req.url?.includes("/issues")) {
        res.end(JSON.stringify([{ number: 1, title: "Sample issue", state: "open", html_url: "https://github.com/Studio1-OSS/OpenCrewBot/issues/1" }]));
      } else if (req.url?.includes("/contents/package.json")) {
        res.end(JSON.stringify({ path: "package.json", content: Buffer.from('{"name":"opencrewbot"}').toString("base64"), encoding: "base64", sha: "abc1234" }));
      } else {
        res.statusCode = 404;
        res.end("{}");
      }
    });
    await new Promise<void>((r) => ghServer.listen(0, "127.0.0.1", () => r()));
    const port = (ghServer.address() as { port: number }).port;
    const prevUrl = process.env.GITHUB_API_URL;
    process.env.GITHUB_API_URL = `http://127.0.0.1:${port}`;
    try {
      const repo = await inspectGithubRepo("Studio1-OSS/OpenCrewBot");
      assert.equal(repo.fullName, "Studio1-OSS/OpenCrewBot");
      assert.ok(repo.treePaths.includes("package.json"));
      const pkg = await readGithubFile("Studio1-OSS/OpenCrewBot", "package.json");
      assert.ok(pkg.content.includes("opencrewbot"));
    } finally {
      if (prevUrl === undefined) delete process.env.GITHUB_API_URL;
      else process.env.GITHUB_API_URL = prevUrl;
      ghServer.close();
    }
  }
});

test("Phase 7: Integration 3 (HTTP MCP Server contract & @mastra/mcp tool discovery over local JSON-RPC server)", async () => {
  await boot();
  // Spin up an isolated local Streamable HTTP MCP JSON-RPC test server
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const bodyStr = Buffer.concat(chunks).toString("utf8");
      let msg: { id?: unknown; method?: string } = {};
      try {
        msg = JSON.parse(bodyStr);
      } catch {
        // ignore
      }
      res.setHeader("Content-Type", "application/json");
      if (msg.method === "initialize") {
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              protocolVersion: "2024-11-05",
              capabilities: { tools: {} },
              serverInfo: { name: "local-test-mcp", version: "1.0.0" },
            },
          }),
        );
        return;
      }
      if (msg.method === "notifications/initialized") {
        res.statusCode = 202;
        res.end();
        return;
      }
      if (msg.method === "tools/list") {
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              tools: [
                {
                  name: "ping_service",
                  description: "Returns service status",
                  inputSchema: { type: "object", properties: { target: { type: "string" } } },
                },
              ],
            },
          }),
        );
        return;
      }
      res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} }));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address() as { port: number };
  const added = await addServer({ name: "Local Test MCP", url: `http://127.0.0.1:${addr.port}/mcp` });

  try {
    const tested = await testServer(added.id);
    assert.equal(tested.tools, 1, "MCP client must discover 1 tool from local HTTP MCP server");
  } finally {
    await removeServer(added.id);
    server.close();
  }
});

test("Phase 11: All 7 MeetUniversity Business Demonstrations execute end-to-end", async () => {
  await boot();

  const d1 = await runBusinessDemo("demo-1-market");
  assert.equal(d1.status, "passed", `Demo 1 summary: ${d1.summary}`);

  const d2 = await runBusinessDemo("demo-2-campaign");
  assert.equal(d2.status, "passed", `Demo 2 summary: ${d2.summary}`);

  const d3 = await runBusinessDemo("demo-3-analytics");
  assert.equal(d3.status, "passed", `Demo 3 summary: ${d3.summary}`);

  const d4 = await runBusinessDemo("demo-4-dev-team", { repo: "Studio1-OSS/OpenCrewBot" });
  assert.equal(d4.status, "passed", `Demo 4 summary: ${d4.summary}`);

  const d5 = await runBusinessDemo("demo-5-routine");
  assert.equal(d5.status, "passed", `Demo 5 summary: ${d5.summary}`);

  const d6 = await runBusinessDemo("demo-6-memory");
  assert.equal(d6.status, "passed", `Demo 6 summary: ${d6.summary}`);

  const d7 = await runBusinessDemo("demo-7-approval");
  assert.equal(d7.status, "passed", `Demo 7 summary: ${d7.summary}`);
});

test("Phase 12: Unfamiliar Business Problem Challenge end-to-end", async () => {
  await boot();
  const preview = await previewAgentFromNaturalLanguage(
    "Create a university admissions research specialist who investigates universities, compares requirements, and prepares structured reports.",
  );
  const specialist = await createBot(preview.config);
  const bots = await listBots();
  const room = await createRoom({
    name: "UK Admissions Taskforce",
    topic: "Unfamiliar expansion assessment",
    emoji: "🎓",
    memberIds: [bots[0].id, specialist.id],
    leadId: bots[0].id,
    responder: "auto",
    projectId: "uk-expansion",
    pinned: false,
  });

  const run = await createWorkflowRun({
    instruction:
      "Investigate UK postgraduate university admission timelines for MeetUniversity (https://www.meetuniversity.com/), benchmark requirements, and send external partner email outreach upon approval.",
    conversationId: `room:${room.id}`,
    projectId: room.projectId,
  });

  await injectMidFlightInstruction(run.run.id, "Prioritize Fall 2027 intake requirements.");
  const paused = await executeWorkflowRun(run.run.id);
  assert.equal(paused.run.status, "WAITING_FOR_APPROVAL");
  assert.ok(paused.approvals.length >= 1);

  // Approve the gated step and verify completion
  await decideApproval(paused.approvals[0].id, "approved", "owner", "Phase 12 gate approved");
  const finished = await executeWorkflowRun(run.run.id);
  assert.equal(finished.run.status, "SUCCEEDED");
  assert.ok(finished.run.finalOutput && finished.run.finalOutput.length > 50);
});
