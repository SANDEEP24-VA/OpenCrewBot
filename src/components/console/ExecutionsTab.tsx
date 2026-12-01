"use client";

import clsx from "clsx";
import { GitBranch, Play, RefreshCw, Send, Square, Users } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import type { TaskStatus, WorkflowRun, WorkflowRunDetails, WorkflowTask } from "@/lib/shared/types";
import { useApp } from "../OpenCrewBotApp";
import { Button, inputClass } from "../ui";

const STATUS_STYLE: Record<string, string> = {
  SUCCEEDED: "bg-ok/15 text-ok ring-ok/30",
  RUNNING: "bg-accent-soft text-[#8db4ff] ring-accent/40",
  READY: "bg-accent-soft text-[#8db4ff] ring-accent/25",
  WAITING_FOR_APPROVAL: "bg-warn-soft text-warn ring-warn/35",
  BLOCKED: "bg-raised-2 text-mute ring-line",
  PENDING: "bg-raised-2 text-mute ring-line",
  FAILED: "bg-danger-soft text-danger ring-danger/35",
  CANCELLED: "bg-raised-2 text-faint ring-line",
};

function statusBadge(status: string) {
  return (
    <span className={clsx("inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold tracking-wide ring-1", STATUS_STYLE[status] ?? "bg-raised-2 text-mute ring-line")}>
      {status}
    </span>
  );
}

/** Topological layer grouping for visual DAG representation. */
function layerTasks(tasks: WorkflowTask[]): WorkflowTask[][] {
  const byKey = new Map(tasks.map((t) => [t.taskKey, t]));
  const depth = new Map<string, number>();
  const getDepth = (k: string, seen = new Set<string>()): number => {
    if (depth.has(k)) return depth.get(k)!;
    if (seen.has(k)) return 0;
    seen.add(k);
    const t = byKey.get(k);
    if (!t || t.dependencies.length === 0) {
      depth.set(k, 0);
      return 0;
    }
    const d = 1 + Math.max(...t.dependencies.map((dep) => getDepth(dep, seen)));
    depth.set(k, d);
    return d;
  };
  for (const t of tasks) getDepth(t.taskKey);
  const maxLayer = Math.max(0, ...[...depth.values()]);
  const layers: WorkflowTask[][] = Array.from({ length: maxLayer + 1 }, () => []);
  for (const t of tasks) layers[depth.get(t.taskKey) ?? 0].push(t);
  return layers;
}

export function ExecutionsTab() {
  const { state, toast } = useApp();
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [details, setDetails] = useState<WorkflowRunDetails | null>(null);
  const [instruction, setInstruction] = useState("");
  const [midFlight, setMidFlight] = useState("");
  const [busy, setBusy] = useState(false);

  const loadRuns = useCallback(async () => {
    try {
      const { runs: list } = await api.listWorkflows();
      setRuns(list);
      if (!selectedId && list.length > 0) setSelectedId(list[0].id);
    } catch {
      // ignore initial
    }
  }, [selectedId]);

  useEffect(() => {
    let cancelled = false;
    api
      .listWorkflows()
      .then(({ runs: list }) => {
        if (cancelled) return;
        setRuns(list);
        setSelectedId((prev) => prev ?? list[0]?.id ?? null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [state.opsVersion]);

  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;
    api
      .getWorkflow(selectedId)
      .then((res) => {
        if (!cancelled) setDetails(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedId, state.opsVersion]);

  const launch = async () => {
    if (!instruction.trim()) return;
    setBusy(true);
    try {
      const res = await api.startWorkflow({ instruction, wait: false });
      setInstruction("");
      setSelectedId(res.run.id);
      setDetails(res);
      await loadRuns();
      toast(`Chief of Staff created run ${res.run.id} (${res.tasks.length} tasks).`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't start workflow.");
    } finally {
      setBusy(false);
    }
  };

  const inject = async () => {
    if (!selectedId || !midFlight.trim()) return;
    setBusy(true);
    try {
      const res = await api.workflowAction(selectedId, { action: "inject", instruction: midFlight });
      setMidFlight("");
      setDetails(res);
      toast("Updated active run with mid-flight instruction.");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't inject instruction.");
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (!selectedId) return;
    try {
      const res = await api.workflowAction(selectedId, { action: "cancel" });
      setDetails(res);
      await loadRuns();
      toast("Workflow cancelled.");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't cancel.");
    }
  };

  const botName = (id: string) => state.bots.find((b) => b.id === id)?.name ?? id;
  const layers = details ? layerTasks(details.tasks) : [];
  const completedCount = details ? details.tasks.filter((t) => (["SUCCEEDED", "FAILED", "CANCELLED"] as TaskStatus[]).includes(t.status)).length : 0;

  return (
    <div className="space-y-6">
      <section className="rounded-2xl bg-raised p-4 ring-1 ring-line">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold">Chief of Staff — Autonomous Execution Launcher</h2>
            <p className="mt-0.5 text-[12.5px] text-mute">
              Submit one complex business objective. Atlas decomposes it into a validated DAG, schedules parallel &amp; sequential tasks, enforces approvals, and consolidates evidence.
            </p>
          </div>
          <Button size="sm" variant="ghost" onClick={() => void loadRuns()}>
            <RefreshCw size={14} /> Refresh
          </Button>
        </div>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            className={inputClass}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder="e.g., Research MeetUniversity vs IDP & Yocket pricing, positioning, and create a Class 11 Aspirations campaign plan"
          />
          <Button variant="primary" disabled={busy || !instruction.trim()} onClick={launch} className="shrink-0">
            <Play size={14} /> {busy ? "Planning…" : "Plan & Execute"}
          </Button>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-[290px_1fr]">
        <aside className="space-y-2 rounded-2xl bg-raised p-3 ring-1 ring-line">
          <h3 className="px-2 text-[12px] font-semibold tracking-wider text-faint uppercase">Workflow Runs ({runs.length})</h3>
          {runs.length === 0 ? (
            <p className="px-2 py-6 text-center text-[13px] text-mute">No runs yet. Launch an objective above or run a Business Demo.</p>
          ) : (
            <ul className="max-h-[540px] space-y-1 overflow-y-auto">
              {runs.map((r) => (
                <li key={r.id}>
                  <button
                    onClick={() => setSelectedId(r.id)}
                    className={clsx(
                      "w-full rounded-xl px-3 py-2.5 text-left transition-colors",
                      selectedId === r.id ? "bg-active ring-1 ring-line-strong" : "hover:bg-hover",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[13.5px] font-medium text-ink">{r.title}</span>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      {statusBadge(r.status)}
                      <span className="text-[11px] text-faint">{r.origin}</span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <section className="space-y-4">
          {!details ? (
            <div className="rounded-2xl bg-raised p-8 text-center text-[13.5px] text-mute ring-1 ring-line">
              Select a workflow run to inspect its execution plan, DAG dependencies, logs, and consolidated deliverable.
            </div>
          ) : (
            <>
              <div className="rounded-2xl bg-raised p-4 ring-1 ring-line">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-[16px] font-semibold">{details.run.title}</h3>
                      {statusBadge(details.run.status)}
                    </div>
                    <p className="mt-1 text-[13px] text-mute">{details.run.objective}</p>
                    <p className="mt-1.5 text-[12px] text-faint">
                      Run <code className="rounded bg-raised-2 px-1">{details.run.id}</code> · Planner: {details.run.plan.plannerSource} · Progress: {completedCount}/{details.tasks.length} tasks
                    </p>
                  </div>
                  {["RUNNING", "WAITING_FOR_APPROVAL", "PLANNING"].includes(details.run.status) && (
                    <Button size="sm" variant="danger" onClick={cancel}>
                      <Square size={12} /> Cancel Run
                    </Button>
                  )}
                </div>

                {["RUNNING", "WAITING_FOR_APPROVAL"].includes(details.run.status) && (
                  <div className="mt-3 flex gap-2 border-t border-line pt-3">
                    <input
                      className={inputClass}
                      value={midFlight}
                      onChange={(e) => setMidFlight(e.target.value)}
                      placeholder="Inject a mid-flight instruction update for remaining tasks…"
                    />
                    <Button size="sm" variant="secondary" disabled={!midFlight.trim() || busy} onClick={inject}>
                      <Send size={13} /> Update Run
                    </Button>
                  </div>
                )}
              </div>

              <div className="rounded-2xl bg-raised p-4 ring-1 ring-line">
                <h4 className="mb-3 flex items-center gap-1.5 text-[13px] font-semibold text-mute">
                  <GitBranch size={14} /> Dependency Execution Graph (Parallel Layers &rarr; Sequential Gates)
                </h4>
                <div className="space-y-4">
                  {layers.map((layer, idx) => (
                    <div key={idx} className="space-y-2">
                      <p className="text-[11px] font-semibold tracking-wider text-faint uppercase">
                        Stage {idx + 1} {layer.length > 1 ? `(${layer.length} concurrent tasks)` : "(sequential)"}
                      </p>
                      <div className="grid gap-2.5 md:grid-cols-2">
                        {layer.map((t) => (
                          <div key={t.id} className="rounded-xl bg-app p-3 ring-1 ring-line">
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-[13.5px] font-medium text-ink">{t.title}</span>
                              {statusBadge(t.status)}
                            </div>
                            <p className="mt-1 text-[12px] text-mute">
                              Agent: <strong>{botName(t.assignedBotId)}</strong> · Key: <code>{t.taskKey}</code> · Retries: {t.retryCount}/{t.maxRetries}
                            </p>
                            {t.dependencies.length > 0 && (
                              <p className="mt-1 text-[11.5px] text-faint">Depends on: {t.dependencies.join(", ")}</p>
                            )}
                            {t.error && <p className="mt-1.5 rounded bg-danger-soft px-2 py-1 text-[12px] text-danger">{t.error}</p>}
                            {t.output && (
                              <details className="mt-2 text-[12px] text-mute">
                                <summary className="cursor-pointer text-[#8db4ff] hover:underline">View task output ({t.output.length} chars)</summary>
                                <pre className="mt-1.5 max-h-48 overflow-y-auto rounded-lg bg-raised p-2.5 font-mono text-[11.5px] whitespace-pre-wrap text-ink">
                                  {t.output}
                                </pre>
                              </details>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {details.delegations.length > 0 && (
                <div className="rounded-2xl bg-raised p-4 ring-1 ring-line">
                  <h4 className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-mute">
                    <Users size={14} /> Agent-to-Agent Delegations ({details.delegations.length})
                  </h4>
                  <ul className="space-y-2 text-[12.5px]">
                    {details.delegations.map((d) => (
                      <li key={d.id} className="rounded-xl bg-app p-3 ring-1 ring-line">
                        <div className="flex items-center justify-between gap-2">
                          <span>
                            <strong>{botName(d.sourceBotId)}</strong> &rarr; <strong>{botName(d.targetBotId)}</strong> ({d.kind}, depth {d.depth})
                          </span>
                          {statusBadge(d.status)}
                        </div>
                        <p className="mt-1 text-mute">{d.objective}</p>
                        {d.response && <p className="mt-1.5 text-[12px] text-ink/90">{d.response.slice(0, 320)}</p>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {details.run.finalOutput && (
                <div className="rounded-2xl bg-raised p-4 ring-1 ring-line">
                  <h4 className="mb-2 text-[13px] font-semibold text-ok">Consolidated Deliverable</h4>
                  <pre className="max-h-96 overflow-y-auto rounded-xl bg-app p-3.5 font-sans text-[13px] leading-relaxed whitespace-pre-wrap text-ink">
                    {details.run.finalOutput}
                  </pre>
                </div>
              )}

              <details className="rounded-2xl bg-raised p-4 ring-1 ring-line">
                <summary className="cursor-pointer text-[13px] font-medium text-mute">Execution Event History ({details.events.length})</summary>
                <ul className="mt-2 max-h-60 space-y-1 overflow-y-auto font-mono text-[11.5px] text-mute">
                  {details.events.map((ev) => (
                    <li key={ev.id}>
                      {ev.createdAt.slice(11, 19)} · <span className="text-ink">{ev.eventType}</span> ({ev.actor}) {JSON.stringify(ev.payload)}
                    </li>
                  ))}
                </ul>
              </details>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
