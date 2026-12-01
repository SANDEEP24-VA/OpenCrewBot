"use client";

import clsx from "clsx";
import { Check, RefreshCw, ShieldAlert, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import type { ApprovalAuditEntry, ApprovalRequest } from "@/lib/shared/types";
import { useApp } from "../OpenCrewBotApp";
import { Button, inputClass } from "../ui";

export function ApprovalsTab() {
  const { state, toast } = useApp();
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [audit, setAudit] = useState<ApprovalAuditEntry[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.listApprovals();
      setApprovals(res.approvals);
      setAudit(res.audit);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    api
      .listApprovals()
      .then((res) => {
        if (cancelled) return;
        setApprovals(res.approvals);
        setAudit(res.audit);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [state.opsVersion]);

  const decide = async (id: string, decision: "approved" | "rejected") => {
    setBusyId(id);
    try {
      await api.decideApproval(id, decision, reasons[id]?.trim() || undefined);
      await load();
      toast(`Approval ${id} ${decision}.`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't record approval decision.");
    } finally {
      setBusyId(null);
    }
  };

  const botName = (id: string) => state.bots.find((b) => b.id === id)?.name ?? id;
  const pending = approvals.filter((a) => a.status === "pending");
  const history = approvals.filter((a) => a.status !== "pending");

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-[16px] font-semibold">Approval Centre &amp; Security Audit</h2>
          <p className="text-[13px] text-mute">
            All external writes, sensitive MCP mutations, and high-risk workflow gates are enforced atomically in the backend with TOCTOU protection.
          </p>
        </div>
        <Button size="sm" variant="ghost" onClick={() => void load()}>
          <RefreshCw size={14} /> Refresh
        </Button>
      </div>

      <section className="space-y-2.5">
        <h3 className="text-[12.5px] font-semibold tracking-wider text-warn uppercase">Pending Decisions ({pending.length})</h3>
        {pending.length === 0 ? (
          <div className="rounded-2xl bg-raised p-6 text-center text-[13.5px] text-mute ring-1 ring-line">
            No pending approvals right now.
          </div>
        ) : (
          pending.map((a) => (
            <div key={a.id} className="rounded-2xl bg-warn-soft p-4 ring-1 ring-warn/35">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldAlert size={16} className="text-warn" />
                  <span className="font-semibold text-ink">{a.toolName}</span>
                  <span className="rounded-full bg-raised px-2 py-0.5 text-[11px] text-mute">
                    Agent: {botName(a.botId)} · Risk: {a.riskLevel}
                  </span>
                </div>
                <span className="text-[11.5px] text-mute">Expires: {new Date(a.expiresAt).toLocaleTimeString()}</span>
              </div>
              <p className="mt-2 text-[13.5px] text-ink">{a.actionPreview}</p>
              <pre className="mt-2 overflow-x-auto rounded-xl bg-app p-2.5 font-mono text-[11.5px] text-mute">{a.argumentsJson}</pre>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input
                  className={clsx(inputClass, "max-w-sm py-1.5 text-[13px]")}
                  value={reasons[a.id] ?? ""}
                  onChange={(e) => setReasons((r) => ({ ...r, [a.id]: e.target.value }))}
                  placeholder="Optional reason / audit note…"
                />
                <Button size="sm" variant="danger" disabled={busyId === a.id} onClick={() => void decide(a.id, "rejected")}>
                  <X size={13} /> Reject
                </Button>
                <Button size="sm" variant="primary" disabled={busyId === a.id} onClick={() => void decide(a.id, "approved")}>
                  <Check size={13} /> Approve &amp; Resume
                </Button>
              </div>
            </div>
          ))
        )}
      </section>

      <section className="space-y-2.5">
        <h3 className="text-[12.5px] font-semibold tracking-wider text-faint uppercase">Decision History ({history.length})</h3>
        {history.length === 0 ? (
          <p className="text-[13px] text-mute">No historical decisions recorded yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl bg-raised ring-1 ring-line">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-line text-[11.5px] text-faint uppercase">
                <tr>
                  <th className="px-4 py-2.5">ID</th>
                  <th className="px-4 py-2.5">Action</th>
                  <th className="px-4 py-2.5">Agent</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Actor / Reason</th>
                  <th className="px-4 py-2.5">Executed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {history.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-2.5 font-mono text-[12px] text-mute">{a.id}</td>
                    <td className="px-4 py-2.5">{a.actionPreview}</td>
                    <td className="px-4 py-2.5">{botName(a.botId)}</td>
                    <td className="px-4 py-2.5">
                      <span className={clsx("font-medium", a.status === "approved" ? "text-ok" : a.status === "rejected" ? "text-danger" : "text-mute")}>
                        {a.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-mute">{[a.actor, a.reason].filter(Boolean).join(" — ") || "—"}</td>
                    <td className="px-4 py-2.5 text-mute">{a.executedAt ? "Yes" : "Never"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {audit.length > 0 && (
        <details className="rounded-2xl bg-raised p-4 ring-1 ring-line">
          <summary className="cursor-pointer text-[13px] font-medium text-mute">Immutable Approval Audit Log ({audit.length})</summary>
          <ul className="mt-2 max-h-60 space-y-1 overflow-y-auto font-mono text-[11.5px] text-mute">
            {audit.map((e) => (
              <li key={e.id}>
                {e.createdAt.slice(11, 19)} · {e.approvalId} · <span className="text-ink">{e.eventType}</span> by {e.actor} {JSON.stringify(e.details)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
