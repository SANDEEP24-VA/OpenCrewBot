"use client";

import clsx from "clsx";
import { Activity, BarChart3, Clock, Cpu, Pause, Play, Plus, RefreshCw, Rocket, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import type { DemoExecutionResult } from "@/lib/server/demos";
import type { FunnelAnalysisResult } from "@/lib/server/spreadsheet";
import type { IntegrationHealth, ModelOption, ModelUsageEntry, ScheduledWorkflow } from "@/lib/shared/types";
import { useApp } from "../OpenCrewBotApp";
import { Button, inputClass } from "../ui";

const DEMOS = [
  { id: "demo-1-market", label: "1. Market Intelligence (MeetUniversity)" },
  { id: "demo-2-campaign", label: "2. Marketing Campaign (Class 11 Aspirations)" },
  { id: "demo-3-analytics", label: "3. Business Analysis (CSV/XLSX)" },
  { id: "demo-4-dev-team", label: "4. Development Team (GitHub + Approval Gate)" },
  { id: "demo-5-routine", label: "5. Autonomous Routine (Scheduled Monitor)" },
  { id: "demo-6-memory", label: "6. Persistent Memory & File Correction" },
  { id: "demo-7-approval", label: "7. Human Intervention & Rejection Proof" },
];

export function SchedulesModelsTab({ section }: { section: "schedules" | "integrations" | "models" | "demos" }) {
  const { state, setPanel, toast } = useApp();

  // Schedules state
  const [schedules, setSchedules] = useState<ScheduledWorkflow[]>([]);
  const [schedForm, setSchedForm] = useState({ name: "", cronExpr: "0 9 * * *", instruction: "" });

  // Integrations & Analytics state
  const [integrations, setIntegrations] = useState<IntegrationHealth[]>([]);
  const [probing, setProbing] = useState(false);
  const [analysis, setAnalysis] = useState<FunnelAnalysisResult | null>(null);
  const [analyzing, setAnalyzing] = useState(false);

  // Models & Usage state
  const [usage, setUsage] = useState<{
    logs: ModelUsageEntry[];
    totals: { calls: number; inputTokens: number; outputTokens: number; fallbacks: number; knownCostUsd: number };
    ollamaModels: ModelOption[];
    modelCount: number;
  } | null>(null);

  // Demos state
  const [demoRepo, setDemoRepo] = useState("Studio1-OSS/OpenCrewBot");
  const [demoResults, setDemoResults] = useState<Record<string, DemoExecutionResult>>({});
  const [runningDemo, setRunningDemo] = useState<string | null>(null);

  const loadSchedules = useCallback(async () => {
    try {
      const res = await api.listSchedules();
      setSchedules(res.schedules);
    } catch {
      // ignore
    }
  }, []);

  const loadHealth = useCallback(async (probe = false) => {
    if (probe) setProbing(true);
    try {
      const res = await api.integrationHealth(probe);
      setIntegrations(res.integrations);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Health probe failed.");
    } finally {
      setProbing(false);
    }
  }, [toast]);

  const loadUsage = useCallback(async () => {
    try {
      setUsage(await api.usageStats());
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (section === "schedules") {
      api
        .listSchedules()
        .then((res) => {
          if (!cancelled) setSchedules(res.schedules);
        })
        .catch(() => {});
    } else if (section === "integrations") {
      api
        .integrationHealth(false)
        .then((res) => {
          if (!cancelled) setIntegrations(res.integrations);
        })
        .catch(() => {});
    } else if (section === "models") {
      api
        .usageStats()
        .then((res) => {
          if (!cancelled) setUsage(res);
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [section, state.opsVersion]);

  const createSched = async () => {
    try {
      await api.createSchedule(schedForm);
      setSchedForm({ name: "", cronExpr: "0 9 * * *", instruction: "" });
      await loadSchedules();
      toast("Scheduled workflow created.");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't create schedule.");
    }
  };

  const handleSchedAction = async (id: string, action: "pause" | "resume" | "trigger") => {
    try {
      await api.scheduleAction(id, action);
      await loadSchedules();
      toast(`Schedule ${action} completed.`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Schedule action failed.");
    }
  };

  const runSampleSpreadsheet = async (file?: File) => {
    setAnalyzing(true);
    try {
      const res = await api.analyzeSpreadsheet(file);
      setAnalysis(res.analysis);
      toast(`Analyzed ${res.analysis.rowCount} rows across ${res.analysis.segments.length} segments.`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Spreadsheet analysis failed.");
    } finally {
      setAnalyzing(false);
    }
  };

  const executeDemo = async (demoId: string) => {
    setRunningDemo(demoId);
    try {
      const { result } = await api.runDemo(demoId, demoRepo);
      setDemoResults((prev) => ({ ...prev, [demoId]: result }));
      toast(`${result.title}: ${result.status.toUpperCase()}`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Demo execution failed.");
    } finally {
      setRunningDemo(null);
    }
  };

  if (section === "schedules") {
    return (
      <div className="space-y-6">
        <section className="rounded-2xl bg-raised p-4 ring-1 ring-line">
          <h2 className="flex items-center gap-2 text-[16px] font-semibold">
            <Clock size={16} /> Create Scheduled AI Workflow
          </h2>
          <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_160px]">
            <input className={inputClass} value={schedForm.name} onChange={(e) => setSchedForm((f) => ({ ...f, name: e.target.value }))} placeholder="Schedule name" />
            <input className={inputClass} value={schedForm.cronExpr} onChange={(e) => setSchedForm((f) => ({ ...f, cronExpr: e.target.value }))} placeholder="0 9 * * *" />
          </div>
          <div className="mt-2 flex gap-2">
            <input className={inputClass} value={schedForm.instruction} onChange={(e) => setSchedForm((f) => ({ ...f, instruction: e.target.value }))} placeholder="Workflow instruction to execute on schedule…" />
            <Button variant="primary" disabled={!schedForm.name.trim() || !schedForm.instruction.trim()} onClick={() => void createSched()}>
              <Plus size={14} /> Add
            </Button>
          </div>
        </section>

        <section className="space-y-2.5">
          <h3 className="text-[12.5px] font-semibold tracking-wider text-faint uppercase">Persisted Schedules ({schedules.length})</h3>
          {schedules.map((s) => (
            <div key={s.id} className="rounded-2xl bg-raised p-4 ring-1 ring-line">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[15px] font-semibold">{s.name}</span>
                  <span className="ml-2 rounded-full bg-raised-2 px-2 py-0.5 font-mono text-[11px] text-mute">
                    {s.cronExpr || `${s.intervalMs}ms`}
                  </span>
                  <span className={clsx("ml-2 rounded-full px-2 py-0.5 text-[11px] font-medium", s.status === "active" ? "bg-ok/15 text-ok" : "bg-raised-2 text-mute")}>
                    {s.status}
                  </span>
                </div>
                <div className="flex gap-1.5">
                  <Button size="sm" variant="secondary" onClick={() => void handleSchedAction(s.id, "trigger")}>
                    <Play size={12} /> Run now
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void handleSchedAction(s.id, s.enabled ? "pause" : "resume")}>
                    {s.enabled ? <><Pause size={12} /> Pause</> : <><Play size={12} /> Resume</>}
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => void api.deleteSchedule(s.id).then(loadSchedules)}>
                    <Trash2 size={12} />
                  </Button>
                </div>
              </div>
              <p className="mt-1.5 text-[13px] text-mute">{s.instruction}</p>
              <p className="mt-1.5 text-[12px] text-faint">
                Last run: {s.lastRunAt ? `${s.lastRunAt} (${s.lastStatus})` : "Never"} · Next run: {s.nextRunAt ?? "Paused"}
              </p>
            </div>
          ))}
        </section>
      </div>
    );
  }

  if (section === "integrations") {
    const maxRev = analysis ? Math.max(1, ...analysis.chartSeries.map((c) => c.revenue)) : 1;
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-[16px] font-semibold">
              <Activity size={16} /> Integration Health &amp; Live Verification
            </h2>
            <p className="text-[13px] text-mute">Live status probes distinguish genuinely verified integrations from unconfigured OAuth/key adapters.</p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => setPanel({ kind: "connections" })}>
              Manage MCP / Composio
            </Button>
            <Button size="sm" variant="primary" disabled={probing} onClick={() => void loadHealth(true)}>
              <RefreshCw size={13} className={clsx(probing && "animate-spin")} /> {probing ? "Probing…" : "Run Live Probe"}
            </Button>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          {integrations.map((i) => (
            <div key={i.id} className="rounded-2xl bg-raised p-4 ring-1 ring-line">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[14.5px] font-semibold">{i.name}</span>
                <span
                  className={clsx(
                    "rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                    i.liveVerified ? "bg-ok/15 text-ok" : i.configured ? "bg-accent-soft text-[#8db4ff]" : "bg-raised-2 text-faint",
                  )}
                >
                  {i.liveVerified ? "LIVE VERIFIED" : i.mode.toUpperCase()}
                </span>
              </div>
              <p className="mt-1.5 text-[12.5px] text-mute">{i.details}</p>
            </div>
          ))}
        </div>

        <section className="space-y-4 rounded-2xl bg-raised p-4 ring-1 ring-line">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="flex items-center gap-2 text-[15px] font-semibold">
                <BarChart3 size={16} /> CSV / XLSX Business Funnel Analyzer
              </h3>
              <p className="text-[12.5px] text-mute">Upload a real CSV/XLSX dataset or run on MeetUniversity&apos;s sample funnel dataset.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="cursor-pointer rounded-full bg-raised-2 px-3.5 py-1.5 text-[13px] font-medium hover:bg-[#2f2f2f]">
                Upload CSV/XLSX
                <input
                  type="file"
                  accept=".csv,.xlsx"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void runSampleSpreadsheet(f);
                  }}
                />
              </label>
              <Button size="sm" variant="primary" disabled={analyzing} onClick={() => void runSampleSpreadsheet()}>
                {analyzing ? "Calculating…" : "Analyze Sample Funnel"}
              </Button>
            </div>
          </div>

          {analysis && (
            <div className="space-y-4 border-t border-line pt-4">
              <div className="grid gap-3 sm:grid-cols-4">
                <div className="rounded-xl bg-app p-3 ring-1 ring-line">
                  <p className="text-[11px] text-faint uppercase">Leads ({analysis.columnsUsed.leads})</p>
                  <p className="mt-1 text-[18px] font-semibold">{analysis.totals.leads.toLocaleString()}</p>
                </div>
                <div className="rounded-xl bg-app p-3 ring-1 ring-line">
                  <p className="text-[11px] text-faint uppercase">Enrolled ({analysis.columnsUsed.enrolled})</p>
                  <p className="mt-1 text-[18px] font-semibold">{analysis.totals.enrolled.toLocaleString()}</p>
                </div>
                <div className="rounded-xl bg-app p-3 ring-1 ring-line">
                  <p className="text-[11px] text-faint uppercase">Overall Conv</p>
                  <p className="mt-1 text-[18px] font-semibold text-ok">{analysis.totals.overallConversionPct}%</p>
                </div>
                <div className="rounded-xl bg-app p-3 ring-1 ring-line">
                  <p className="text-[11px] text-faint uppercase">Total Revenue</p>
                  <p className="mt-1 text-[18px] font-semibold">${analysis.totals.revenue.toLocaleString()}</p>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-[12px] font-semibold text-mute">Revenue by Segment (computed from {analysis.rowCount} rows)</p>
                {analysis.chartSeries.map((c) => (
                  <div key={c.label} className="space-y-1">
                    <div className="flex justify-between text-[12px]">
                      <span>{c.label}</span>
                      <span className="text-mute">${c.revenue.toLocaleString()} ({c.enrolled}/{c.leads} enrolled)</span>
                    </div>
                    <div className="h-2.5 overflow-hidden rounded-full bg-app">
                      <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(4, Math.round((c.revenue / maxRev) * 100))}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    );
  }

  if (section === "models") {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-[16px] font-semibold">
              <Cpu size={16} /> Multi-Model Providers &amp; Usage Telemetry
            </h2>
            <p className="text-[13px] text-mute">Supports Nebius Token Factory, local Ollama, OpenAI-compatible endpoints, and deterministic mock fallback.</p>
          </div>
          <Button size="sm" variant="ghost" onClick={() => void loadUsage()}>
            <RefreshCw size={13} /> Refresh
          </Button>
        </div>

        {usage && (
          <>
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-2xl bg-raised p-4 ring-1 ring-line">
                <p className="text-[11.5px] text-faint uppercase">Catalog Models</p>
                <p className="mt-1 text-[20px] font-semibold">{usage.modelCount}</p>
                <p className="text-[12px] text-mute">{usage.ollamaModels.length} local Ollama live</p>
              </div>
              <div className="rounded-2xl bg-raised p-4 ring-1 ring-line">
                <p className="text-[11.5px] text-faint uppercase">Model Calls Logged</p>
                <p className="mt-1 text-[20px] font-semibold">{usage.totals.calls}</p>
                <p className="text-[12px] text-mute">{usage.totals.fallbacks} fallback(s)</p>
              </div>
              <div className="rounded-2xl bg-raised p-4 ring-1 ring-line">
                <p className="text-[11.5px] text-faint uppercase">Total Tokens</p>
                <p className="mt-1 text-[20px] font-semibold">{(usage.totals.inputTokens + usage.totals.outputTokens).toLocaleString()}</p>
                <p className="text-[12px] text-mute">{usage.totals.inputTokens} in / {usage.totals.outputTokens} out</p>
              </div>
              <div className="rounded-2xl bg-raised p-4 ring-1 ring-line">
                <p className="text-[11.5px] text-faint uppercase">Tracked Cost</p>
                <p className="mt-1 text-[20px] font-semibold">${usage.totals.knownCostUsd.toFixed(4)}</p>
                <p className="text-[12px] text-mute">Only reported when pricing known</p>
              </div>
            </div>

            {usage.ollamaModels.length > 0 && (
              <div className="rounded-2xl bg-raised p-4 ring-1 ring-line">
                <h3 className="text-[13px] font-semibold text-ok">Local Ollama Models Detected</h3>
                <div className="mt-2 flex flex-wrap gap-2">
                  {usage.ollamaModels.map((m) => (
                    <span key={m.id} className="rounded-full bg-ok/15 px-3 py-1 text-[12px] text-ok">
                      {m.id}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="overflow-x-auto rounded-2xl bg-raised ring-1 ring-line">
              <table className="w-full text-left text-[12.5px]">
                <thead className="border-b border-line text-[11px] text-faint uppercase">
                  <tr>
                    <th className="px-4 py-2.5">Provider</th>
                    <th className="px-4 py-2.5">Model Used</th>
                    <th className="px-4 py-2.5">Fallback</th>
                    <th className="px-4 py-2.5">Tokens</th>
                    <th className="px-4 py-2.5">Latency</th>
                    <th className="px-4 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {usage.logs.slice(0, 30).map((l) => (
                    <tr key={l.id}>
                      <td className="px-4 py-2">{l.provider}</td>
                      <td className="px-4 py-2 font-mono text-[12px]">{l.modelId}</td>
                      <td className="px-4 py-2 text-mute">{l.fallbackUsed ? `Yes (from ${l.requestedModel})` : "No"}</td>
                      <td className="px-4 py-2">{l.inputTokens + l.outputTokens}</td>
                      <td className="px-4 py-2">{l.latencyMs}ms</td>
                      <td className="px-4 py-2">{l.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    );
  }

  // section === "demos"
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-[16px] font-semibold">
            <Rocket size={16} /> MeetUniversity — 7 Real Business Demonstrations
          </h2>
          <p className="text-[13px] text-mute">Execute real backend workflows, live HTTP/GitHub probes, CSV math, memory provenance, and rejection gates.</p>
        </div>
        <input
          className={clsx(inputClass, "w-64 py-1.5 text-[13px]")}
          value={demoRepo}
          onChange={(e) => setDemoRepo(e.target.value)}
          placeholder="GitHub owner/repo for Demo 4"
        />
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {DEMOS.map((d) => {
          const res = demoResults[d.id];
          return (
            <div key={d.id} className="flex flex-col justify-between rounded-2xl bg-raised p-4 ring-1 ring-line">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[14px] font-semibold">{d.label}</span>
                  {res && (
                    <span className={clsx("rounded-full px-2 py-0.5 text-[11px] font-semibold", res.status === "passed" ? "bg-ok/15 text-ok" : "bg-warn-soft text-warn")}>
                      {res.status.toUpperCase()}
                    </span>
                  )}
                </div>
                {res && (
                  <>
                    <p className="mt-2 text-[12.5px] text-ink/90">{res.summary}</p>
                    <details className="mt-2 text-[12px] text-mute">
                      <summary className="cursor-pointer text-[#8db4ff]">Inspect verified artifacts</summary>
                      <pre className="mt-1.5 max-h-56 overflow-y-auto rounded-xl bg-app p-2.5 font-mono text-[11px] whitespace-pre-wrap text-ink">
                        {JSON.stringify(res.artifacts, null, 2)}
                      </pre>
                    </details>
                  </>
                )}
              </div>
              <div className="mt-3 flex justify-end">
                <Button size="sm" variant="primary" disabled={runningDemo !== null} onClick={() => void executeDemo(d.id)}>
                  <Play size={12} /> {runningDemo === d.id ? "Running…" : "Execute Demo"}
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
