"use client";

import clsx from "clsx";
import { BookOpen, Database, Plus, Sparkles } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import type { MemoryRecord, MemoryScope, SkillManifest } from "@/lib/shared/types";
import { useApp } from "../OpenCrewBotApp";
import { BotAvatar, Button, inputClass } from "../ui";

export function SkillsMemoryTab() {
  const { state, setPanel, open, toast } = useApp();
  const [skills, setSkills] = useState<SkillManifest[]>([]);
  const [discoverPrompt, setDiscoverPrompt] = useState("");
  const [matchedIds, setMatchedIds] = useState<string[] | null>(null);

  const [scope, setScope] = useState<MemoryScope>("agent");
  const [scopeId, setScopeId] = useState<string>("");
  const [memContent, setMemContent] = useState("");
  const [memRecords, setMemRecords] = useState<MemoryRecord[]>([]);
  const [newNote, setNewNote] = useState("");
  const [saving, setSaving] = useState(false);

  const activeScopeId =
    scope === "agent"
      ? state.bots.some((b) => b.id === scopeId)
        ? scopeId
        : (state.bots[0]?.id ?? "")
      : scope === "room"
        ? state.rooms.some((r) => r.id === scopeId)
          ? scopeId
          : (state.rooms[0]?.id ?? "")
        : scopeId || "meetuniversity-hq";

  useEffect(() => {
    void api.listSkills().then(({ skills: s }) => setSkills(s)).catch(() => {});
  }, []);

  const loadMemory = useCallback(async () => {
    if (!activeScopeId) return;
    try {
      const res = await api.getScopedMemory(scope, activeScopeId);
      setMemContent(res.content);
      setMemRecords(res.records);
    } catch {
      // ignore
    }
  }, [scope, activeScopeId]);

  useEffect(() => {
    if (!activeScopeId) return;
    let cancelled = false;
    api
      .getScopedMemory(scope, activeScopeId)
      .then((res) => {
        if (cancelled) return;
        setMemContent(res.content);
        setMemRecords(res.records);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [scope, activeScopeId, state.opsVersion]);

  const runDiscover = async () => {
    if (!discoverPrompt.trim()) {
      setMatchedIds(null);
      return;
    }
    try {
      const res = await api.discoverSkills(discoverPrompt);
      setMatchedIds(res.skills.map((s) => s.id));
    } catch (error) {
      toast(error instanceof Error ? error.message : "Skill discovery failed.");
    }
  };

  const saveMemory = async () => {
    if (!activeScopeId) return;
    setSaving(true);
    try {
      await api.saveScopedMemory({ scope, scopeId: activeScopeId, content: memContent });
      await loadMemory();
      toast("Memory saved and provenance updated.");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't save memory.");
    } finally {
      setSaving(false);
    }
  };

  const addNote = async () => {
    if (!activeScopeId || !newNote.trim()) return;
    setSaving(true);
    try {
      await api.saveScopedMemory({ scope, scopeId: activeScopeId, note: newNote, section: "Decisions & Preferences", reason: "Added via Memory Manager" });
      setNewNote("");
      await loadMemory();
      toast("Saved memory entry with provenance.");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't add note.");
    } finally {
      setSaving(false);
    }
  };

  const projectIds = [...new Set(["meetuniversity-hq", "meetuniversity-growth", "opencrewbot-eng", "meetuniversity-ops", ...state.rooms.map((r) => r.projectId).filter((p): p is string => Boolean(p))])];

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[16px] font-semibold">Specialized Agent Workforce ({state.bots.length} agents)</h2>
            <p className="text-[13px] text-mute">Configurable Mastra agents with individual permissions, skills, tools, and memory.</p>
          </div>
          <Button variant="primary" size="sm" onClick={() => setPanel({ kind: "new-bot" })}>
            <Plus size={14} /> Dynamic Agent Factory
          </Button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {state.bots.map((bot) => (
            <button
              key={bot.id}
              onClick={() => open(`dm:${bot.id}`)}
              className="flex items-start gap-3 rounded-2xl bg-raised p-3.5 text-left ring-1 ring-line transition-colors hover:bg-hover"
            >
              <BotAvatar bot={bot} size={36} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[14px] font-semibold">{bot.name}</span>
                  <span className="rounded-full bg-raised-2 px-2 py-0.5 text-[11px] text-mute">{bot.approval}</span>
                </div>
                <p className="truncate text-[12px] text-[#8db4ff]">{bot.title || `@${bot.handle}`}</p>
                <p className="mt-1 line-clamp-2 text-[12px] text-mute">{bot.description}</p>
                {bot.skills.length > 0 && (
                  <p className="mt-1.5 truncate text-[11px] text-faint">Skills: {bot.skills.join(", ")}</p>
                )}
              </div>
            </button>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-[16px] font-semibold">
              <BookOpen size={16} /> Reusable Skills Registry ({skills.length})
            </h2>
            <p className="text-[13px] text-mute">Structured manifests with schemas, tool bindings, and validation rules loaded dynamically per task.</p>
          </div>
          <div className="flex gap-2">
            <input
              className={clsx(inputClass, "w-64 py-1.5 text-[13px]")}
              value={discoverPrompt}
              onChange={(e) => setDiscoverPrompt(e.target.value)}
              placeholder="Test skill discovery for task…"
            />
            <Button size="sm" variant="secondary" onClick={runDiscover}>
              <Sparkles size={13} /> Match
            </Button>
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {skills.map((s) => {
            const matched = matchedIds?.includes(s.id);
            return (
              <div key={s.id} className={clsx("rounded-2xl bg-raised p-4 ring-1", matched ? "ring-accent" : "ring-line")}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[14.5px] font-semibold">{s.name}</span>
                  <span className="rounded-full bg-raised-2 px-2.5 py-0.5 text-[11px] text-mute">{s.category}</span>
                </div>
                <p className="mt-1 text-[12.5px] text-mute">{s.description}</p>
                <p className="mt-2 text-[11.5px] text-faint">Tools: {s.tools.join(", ")} · Capabilities: {s.requiredCapabilities.join(", ")}</p>
              </div>
            );
          })}
        </div>
      </section>

      <section className="space-y-3 rounded-2xl bg-raised p-4 ring-1 ring-line">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-[16px] font-semibold">
              <Database size={16} /> Persistent Memory &amp; Provenance Manager
            </h2>
            <p className="text-[13px] text-mute">Inspect or correct individual agent, shared room, or shared project memory. User corrections supersede stale notes.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {(["agent", "room", "project"] as MemoryScope[]).map((sc) => (
              <Button key={sc} size="sm" variant={scope === sc ? "primary" : "secondary"} onClick={() => { setScope(sc); setScopeId(""); }}>
                {sc.charAt(0).toUpperCase() + sc.slice(1)}
              </Button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {scope === "agent" && (
            <select className={clsx(inputClass, "max-w-xs")} value={activeScopeId} onChange={(e) => setScopeId(e.target.value)}>
              {state.bots.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.title})
                </option>
              ))}
            </select>
          )}
          {scope === "room" && (
            <select className={clsx(inputClass, "max-w-xs")} value={activeScopeId} onChange={(e) => setScopeId(e.target.value)}>
              {state.rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          )}
          {scope === "project" && (
            <select className={clsx(inputClass, "max-w-xs")} value={activeScopeId} onChange={(e) => setScopeId(e.target.value)}>
              {projectIds.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex gap-2">
          <input
            className={inputClass}
            value={newNote}
            onChange={(e) => setNewNote(e.target.value)}
            placeholder="Add a durable preference or business decision with provenance…"
          />
          <Button variant="secondary" disabled={saving || !newNote.trim()} onClick={() => void addNote()}>
            Add Record
          </Button>
        </div>

        <textarea
          className={clsx(inputClass, "min-h-48 font-mono text-[12.5px] leading-relaxed")}
          value={memContent}
          onChange={(e) => setMemContent(e.target.value)}
          spellCheck={false}
        />
        <div className="flex justify-end">
          <Button variant="primary" disabled={saving} onClick={() => void saveMemory()}>
            {saving ? "Saving…" : "Save MEMORY.md & Sync Provenance"}
          </Button>
        </div>

        {memRecords.length > 0 && (
          <div className="overflow-x-auto rounded-xl bg-app ring-1 ring-line">
            <table className="w-full text-left text-[12px]">
              <thead className="border-b border-line text-[11px] text-faint uppercase">
                <tr>
                  <th className="px-3 py-2">Content</th>
                  <th className="px-3 py-2">Author</th>
                  <th className="px-3 py-2">Reason</th>
                  <th className="px-3 py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {memRecords.slice().reverse().slice(0, 12).map((r) => (
                  <tr key={r.id}>
                    <td className="px-3 py-2">{r.content}</td>
                    <td className="px-3 py-2 text-mute">{r.authorType}:{r.authorId}</td>
                    <td className="px-3 py-2 text-mute">{r.reason}</td>
                    <td className="px-3 py-2">
                      <span className={clsx(r.status === "active" ? "text-ok" : "text-faint")}>
                        {r.status}{r.edited ? " (user-edited)" : ""}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
