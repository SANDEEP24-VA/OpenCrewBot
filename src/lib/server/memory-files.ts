// Persistent Markdown memory for individual agents, shared rooms, and shared
// projects, backed by SQLite provenance records (`memory_records`) and automatic
// secret redaction. User edits always take precedence over stale bot entries.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { MemoryRecord, MemoryScope } from "@/lib/shared/types";
import { PROJECT_WORKSPACES_DIR, ROOM_WORKSPACES_DIR, WORKSPACES_DIR } from "./config";
import { publish } from "./bus";
import { listMemoryRecords, saveMemoryRecord } from "./db";

/** How much of MEMORY.md goes into the prompt. The file itself can be longer. */
export const MEMORY_PROMPT_LIMIT = { lines: 200, bytes: 16 * 1024 };

function cleanId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, "") || "default";
}

export function workspaceDir(botId: string): string {
  const dir = join(/*turbopackIgnore: true*/ WORKSPACES_DIR, cleanId(botId));
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function scopeDir(scope: MemoryScope, scopeId: string): string {
  if (scope === "agent") return workspaceDir(scopeId);
  const root = scope === "room" ? ROOM_WORKSPACES_DIR : PROJECT_WORKSPACES_DIR;
  const dir = join(/*turbopackIgnore: true*/ root, cleanId(scopeId));
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function memoryPath(botId: string, scope: MemoryScope = "agent"): string {
  return join(scopeDir(scope, botId), "MEMORY.md");
}

export function readMemory(scopeId: string, scope: MemoryScope = "agent"): string {
  const path = memoryPath(scopeId, scope);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

const SECRET_PATTERNS: RegExp[] = [
  /\b(sk|pk|rk|tvly|ak|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{12,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(password|passwd|secret|api[_-]?key|token)\s*[:=]\s*\S+/gi,
];

/** Bots sometimes "helpfully" remember a key they saw. They don't get to keep it. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (m) => `«redacted ${m.length} chars»`);
  }
  return out;
}

export function writeMemory(scopeId: string, content: string, scope: MemoryScope = "agent"): string {
  const path = memoryPath(scopeId, scope);
  const clean = redactSecrets(content);
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, clean, { mode: 0o600 });
  renameSync(tmp, path);
  return clean;
}

export function deleteWorkspace(botId: string): void {
  rmSync(workspaceDir(botId), { recursive: true, force: true });
}

/** The slice of MEMORY.md that loads into the prompt, and whether it was cut. */
export function memoryForPrompt(scopeId: string, scope: MemoryScope = "agent"): { text: string; truncated: boolean } {
  const full = readMemory(scopeId, scope);
  let text = full.split("\n").slice(0, MEMORY_PROMPT_LIMIT.lines).join("\n");
  if (Buffer.byteLength(text) > MEMORY_PROMPT_LIMIT.bytes) {
    text = Buffer.from(text).subarray(0, MEMORY_PROMPT_LIMIT.bytes).toString("utf8");
  }
  return { text: text.trim(), truncated: text.length < full.trimEnd().length };
}

export function appendMemory(scopeId: string, note: string, section?: string, scope: MemoryScope = "agent"): string {
  const today = new Date().toISOString().slice(0, 10);
  const line = `- ${note.trim().replace(/\n+/g, " ")} _(${today})_`;
  let content = readMemory(scopeId, scope).trimEnd();
  if (section) {
    const heading = `## ${section.trim()}`;
    const idx = content.split("\n").findIndex((l) => l.trim().toLowerCase() === heading.toLowerCase());
    if (idx >= 0) {
      const lines = content.split("\n");
      let end = idx + 1;
      while (end < lines.length && !lines[end].startsWith("## ")) end++;
      while (end > idx + 1 && lines[end - 1].trim() === "") end--;
      lines.splice(end, 0, line);
      content = lines.join("\n");
    } else {
      content = `${content}${content ? "\n\n" : ""}${heading}\n${line}`;
    }
  } else {
    const afterHeading = /(^|\n)#[^\n]*$/.test(content);
    content = `${content}${content ? (afterHeading ? "\n\n" : "\n") : ""}${line}`;
  }
  return writeMemory(scopeId, `${content}\n`, scope);
}

export function editMemory(scopeId: string, find: string, replace: string, scope: MemoryScope = "agent"): { ok: boolean; reason?: string } {
  const content = readMemory(scopeId, scope);
  const count = content.split(find).length - 1;
  if (!find || count === 0) return { ok: false, reason: "That exact text isn't in MEMORY.md. Read it again and copy the text exactly." };
  if (count > 1) return { ok: false, reason: `That text appears ${count} times. Include more surrounding words so it matches once.` };
  writeMemory(scopeId, content.replace(find, replace), scope);
  return { ok: true };
}

// ── Provenance & Conflict Resolution (Phase 4) ──────────────────────────

function extractTopicKey(text: string): string | null {
  const cleaned = text.toLowerCase().replace(/[^a-z0-9\s:=-]/g, " ");
  const kv = cleaned.match(/\b(prefer|tone|style|format|currency|language|budget|deadline|target|focus|model|approval)\b/);
  return kv ? kv[1] : null;
}

export async function addMemoryWithProvenance(input: {
  scope: MemoryScope;
  scopeId: string;
  section?: string;
  note: string;
  authorType: "user" | "bot" | "system";
  authorId: string;
  reason: string;
  sourceTaskId?: string;
  sourceConversationId?: string;
}): Promise<{ record: MemoryRecord; markdown: string }> {
  const cleanNote = redactSecrets(input.note.trim());
  const section = input.section?.trim() || "General";
  const nowIso = new Date().toISOString();

  // Conflict resolution: if a new user preference or matching topic key exists, supersede the older record
  const existing = await listMemoryRecords(input.scope, input.scopeId, false);
  const newKey = extractTopicKey(cleanNote);
  let supersedesId: string | undefined;

  for (const rec of existing) {
    const sameExact = rec.content.toLowerCase() === cleanNote.toLowerCase();
    const sameTopic = newKey && extractTopicKey(rec.content) === newKey && rec.section.toLowerCase() === section.toLowerCase();
    if (sameExact || (sameTopic && (input.authorType === "user" || rec.authorType !== "user"))) {
      rec.status = "superseded";
      rec.updatedAt = nowIso;
      await saveMemoryRecord(rec);
      supersedesId = rec.id;
      // Also update markdown line in place if exact/topic match exists
      const md = readMemory(input.scopeId, input.scope);
      const lineToReplace = md.split("\n").find((l) => l.includes(rec.content));
      if (lineToReplace) {
        const today = nowIso.slice(0, 10);
        editMemory(input.scopeId, lineToReplace, `- ${cleanNote.replace(/\n+/g, " ")} _(${today})_`, input.scope);
      }
    }
  }

  const record: MemoryRecord = {
    id: `mem-${randomUUID().slice(0, 10)}`,
    scope: input.scope,
    scopeId: input.scopeId,
    section,
    content: cleanNote,
    authorType: input.authorType,
    authorId: input.authorId,
    reason: input.reason,
    sourceTaskId: input.sourceTaskId,
    sourceConversationId: input.sourceConversationId,
    supersedesId,
    status: "active",
    edited: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  await saveMemoryRecord(record);

  let markdown = readMemory(input.scopeId, input.scope);
  if (!markdown.includes(cleanNote)) {
    markdown = appendMemory(input.scopeId, cleanNote, section, input.scope);
  }
  publish({ type: "memory-changed", botId: input.scopeId, scope: input.scope, scopeId: input.scopeId });
  return { record, markdown };
}

/**
 * Called when a human edits MEMORY.md directly (via UI or file editor).
 * Marks superseded conflicting entries and records an authoritative user-edited
 * provenance entry so agents immediately respect the correction.
 */
export async function syncManualMemoryEdit(
  scope: MemoryScope,
  scopeId: string,
  newMarkdown: string,
  actor = "owner",
): Promise<{ content: string; recordsUpdated: number }> {
  const previous = readMemory(scopeId, scope);
  const clean = writeMemory(scopeId, newMarkdown, scope);
  const nowIso = new Date().toISOString();

  const existing = await listMemoryRecords(scope, scopeId, false);
  let recordsUpdated = 0;

  // Any existing active record whose content was removed or altered in the edited file is superseded.
  for (const rec of existing) {
    if (!clean.includes(rec.content)) {
      rec.status = "superseded";
      rec.edited = true;
      rec.updatedAt = nowIso;
      await saveMemoryRecord(rec);
      recordsUpdated++;
    }
  }

  // Record newly added or edited bullet lines with authoritative user provenance.
  const prevLines = new Set(previous.split("\n").map((l) => l.trim()));
  const nextLines = clean.split("\n").map((l) => l.trim());
  let currentSection = "General";

  for (const line of nextLines) {
    if (line.startsWith("## ")) {
      currentSection = line.slice(3).trim();
      continue;
    }
    if (!line.startsWith("- ") || prevLines.has(line)) continue;
    const stripped = line
      .slice(2)
      .replace(/\s+_\(\d{4}-\d{2}-\d{2}\)_$/, "")
      .trim();
    if (!stripped) continue;
    await saveMemoryRecord({
      id: `mem-${randomUUID().slice(0, 10)}`,
      scope,
      scopeId,
      section: currentSection,
      content: stripped,
      authorType: "user",
      authorId: actor,
      reason: "User manual correction in MEMORY.md (authoritative override)",
      status: "active",
      edited: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    recordsUpdated++;
  }

  publish({ type: "memory-changed", botId: scopeId, scope, scopeId });
  return { content: clean, recordsUpdated };
}

export async function getScopedMemorySummary(params: {
  botId: string;
  roomId?: string;
  projectId?: string;
}): Promise<{
  agentMemory: { text: string; truncated: boolean };
  roomMemory?: { text: string; truncated: boolean };
  projectMemory?: { text: string; truncated: boolean };
}> {
  return {
    agentMemory: memoryForPrompt(params.botId, "agent"),
    roomMemory: params.roomId ? memoryForPrompt(params.roomId, "room") : undefined,
    projectMemory: params.projectId ? memoryForPrompt(params.projectId, "project") : undefined,
  };
}
