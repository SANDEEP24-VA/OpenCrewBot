"use client";

import clsx from "clsx";
import { Activity, BookOpen, Clock, Cpu, GitBranch, MessageSquare, Rocket, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { ExecutionsTab } from "./console/ExecutionsTab";
import { ApprovalsTab } from "./console/ApprovalsTab";
import { SkillsMemoryTab } from "./console/SkillsMemoryTab";
import { SchedulesModelsTab } from "./console/SchedulesModelsTab";

export type ConsoleTab = "executions" | "approvals" | "agents_memory" | "schedules" | "integrations" | "models" | "demos";

const TABS: { id: ConsoleTab; label: string; icon: React.ReactNode }[] = [
  { id: "executions", label: "Executions & DAG", icon: <GitBranch size={14} /> },
  { id: "approvals", label: "Approval Centre", icon: <ShieldAlert size={14} /> },
  { id: "agents_memory", label: "Agents, Skills & Memory", icon: <BookOpen size={14} /> },
  { id: "schedules", label: "Schedules", icon: <Clock size={14} /> },
  { id: "integrations", label: "Integrations & Analytics", icon: <Activity size={14} /> },
  { id: "models", label: "Models & Usage", icon: <Cpu size={14} /> },
  { id: "demos", label: "Business Demos", icon: <Rocket size={14} /> },
];

export function WorkforceConsole({ onBackToChat }: { onBackToChat: () => void }) {
  const [tab, setTab] = useState<ConsoleTab>("executions");

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-app">
      <header className="flex flex-wrap items-center gap-2 border-b border-line bg-side px-4 py-3">
        <button
          onClick={onBackToChat}
          className="inline-flex items-center gap-1.5 rounded-full bg-raised px-3 py-1.5 text-[13px] font-medium text-ink ring-1 ring-line hover:bg-raised-2"
        >
          <MessageSquare size={14} /> Chat
        </button>
        <div className="flex flex-wrap items-center gap-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={clsx(
                "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] transition-colors",
                tab === t.id ? "bg-accent text-accent-ink font-medium" : "text-mute hover:bg-hover hover:text-ink",
              )}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        <div className="mx-auto max-w-6xl">
          {tab === "executions" && <ExecutionsTab />}
          {tab === "approvals" && <ApprovalsTab />}
          {tab === "agents_memory" && <SkillsMemoryTab />}
          {(tab === "schedules" || tab === "integrations" || tab === "models" || tab === "demos") && (
            <SchedulesModelsTab section={tab} />
          )}
        </div>
      </div>
    </div>
  );
}
