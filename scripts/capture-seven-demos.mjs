// Independently run all seven MeetUniversity demos and persist rich evidence.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const { boot } = await import("../src/lib/server/service.ts");
const { runBusinessDemo } = await import("../src/lib/server/demos.ts");

await boot();
const ids = ["demo-1-market","demo-2-campaign","demo-3-analytics","demo-4-dev-team","demo-5-routine","demo-6-memory","demo-7-approval"];
const out = [];
for (const id of ids) {
  const r = await runBusinessDemo(id).catch((e) => ({ demoId: id, title: id, status: "failed", summary: e?.message ?? String(e), artifacts: {}, executedAt: new Date().toISOString() }));
  const art = r.artifacts ?? {};
  out.push({
    id, title: r.title, status: r.status, summary: r.summary,
    executionRunId: r.runId ?? null,
    assignedAgents: (art.tasks ?? []).map((t) => t.bot ?? t.assignedBotId) ?? art.assignedAgents ?? [],
    taskDependencyGraph: art.tasks ?? art.taskDependencyGraph ?? null,
    actualTaskOutputs: art.taskOutputs ?? art.actualTaskOutputs ?? null,
    sources: art.sources ?? art.sourceAcquisition ?? null,
    computations: art.computations ?? art.analysis ?? null,
    approvalHistory: art.approvals ?? art.approvalHistory ?? art.isolatedSideEffectCounter ?? null,
    executionMode: art.executionMode ?? "mock-or-live-labelled",
    finalDeliverable: art.finalOutput ?? art.finalDeliverable ?? r.summary,
    verificationTimestamp: new Date().toISOString(),
    executedAt: r.executedAt,
    artifacts: art,
  });
}
mkdirSync(join("docs", "submission", "evidence"), { recursive: true });
writeFileSync(join("docs", "submission", "evidence", "seven-demos.json"), JSON.stringify({ artifact: "seven-meetuniversity-demos", generatedAt: new Date().toISOString(), count: out.length, demos: out }, null, 2));
// Part 9: separate sanitized evidence file per scenario.
const demosDir = join("docs", "submission", "evidence", "demos"); mkdirSync(demosDir, { recursive: true });
for (const d of out) writeFileSync(join(demosDir, `${d.id}.json`), JSON.stringify({ artifact: "meetuniversity-demo", sanitized: true, generatedAt: new Date().toISOString(), ...d }, null, 2));
console.log("wrote", out.length, "demos;", out.map((d) => d.id + "=" + d.status).join(", "));
