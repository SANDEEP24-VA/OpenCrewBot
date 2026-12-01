// What the API routes call. Keeps validation and side effects in one place.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Bot, BotInput, ChatMessage, ConversationId, ConversationSummary, Room, RoomInput } from "@/lib/shared/types";
import { ensureBotDeletable } from "./agent-factory";
import { DATA_DIR } from "./config";
import { InputError } from "./errors";
import * as store from "./db";
import { publish } from "./bus";
import { recoverInterruptedRuns } from "./execution-engine";
import { DEFAULT_MODEL } from "./models";
import { deleteWorkspace, writeMemory } from "./memory-files";
import { forgetConversation, resetBot, runTurn, runningBots, stopConversation } from "./runtime";
import { messagePreview } from "@/lib/shared/preview";
import { roomConversationId, runRoom } from "./rooms";
import { createSchedule, startScheduler } from "./scheduler";

export { InputError };

const g = globalThis as unknown as { __opencrewbotBoot?: Promise<void> };

export function boot(): Promise<void> {
  g.__opencrewbotBoot ??= (async () => {
    await store.db();
    await sweepInterrupted();
    await seed();
    await recoverInterruptedRuns();
    // Effectively-once recovery worker: surface stuck/unknown side effects (no silent retry).
    await import('./effectively-once').then((m) => m.recoverStuckOperations()).catch(() => {});
    startScheduler();
  })();
  return g.__opencrewbotBoot;
}

async function sweepInterrupted() {
  const client = await store.db();
  const rows = await client.execute(`SELECT data FROM messages WHERE data LIKE '%"status":"streaming"%'`);
  for (const r of rows.rows) {
    const m = JSON.parse(String(r.data)) as ChatMessage;
    if (m.status !== "streaming") continue;
    m.status = "stopped";
    m.error = "Interrupted by a server restart.";
    for (const p of m.parts) if (p.kind === "tool" && (p.status === "running" || p.status === "awaiting-approval")) p.status = "denied";
    await store.saveMessage(m);
  }
}

const SEED_MARKER_V2 = join(DATA_DIR, ".seeded-v2");

async function seed() {
  if (existsSync(SEED_MARKER_V2)) return;

  const existingBots = await store.listBots();
  const byHandle = new Map(existingBots.map((b) => [b.handle, b]));
  const baseTools = { webSearch: true, memory: true, codeMode: false, browser: false, askUser: true };

  const ensureBot = async (spec: BotInput & { handle: string }): Promise<Bot> => {
    const existing = byHandle.get(spec.handle);
    if (existing) {
      // Enrich legacy v1 bots with v2 capabilities/skills if empty
      if (!existing.skills.length && spec.skills?.length) {
        return updateBot(existing.id, { skills: spec.skills, capabilities: spec.capabilities });
      }
      return existing;
    }
    const created = await createBot(spec);
    byHandle.set(created.handle, created);
    return created;
  };

  const atlas = await ensureBot({
    name: "Atlas",
    handle: "atlas",
    title: "Chief of Staff",
    description: "Decomposes complex business goals into dependency-aware plans, coordinates teammates, and consolidates deliverables.",
    instructions:
      "Act as Chief of Staff. Turn ambiguous business objectives into ordered task DAGs, identify parallel vs sequential dependencies, assign specialized agents, enforce approvals on external writes, and synthesize verified final deliverables.",
    emoji: "🧭",
    color: "#1f9d6b",
    model: DEFAULT_MODEL,
    autoRouteModel: true,
    tools: baseTools,
    skills: ["presentation-creation"],
    capabilities: ["chief of staff", "planning", "orchestration", "consolidation"],
    expectedOutputFormat: "executive_brief",
    approval: "controlled",
    controlledRules: { allowCategories: ["read", "edit"], maxActionsPerRun: 20 },
    pinned: true,
  });

  const scout = await ensureBot({
    name: "Scout",
    handle: "scout",
    title: "Market Research Analyst",
    description: "Finds primary market evidence, customer segments, and sourced web answers with URLs and timestamps.",
    instructions:
      "Research primary sources before answering. Fetch live pages, cite exact URLs and timestamps, and explicitly state when data is unavailable or unverified.",
    emoji: "🔭",
    color: "#2f7df6",
    model: DEFAULT_MODEL,
    tools: { ...baseTools, codeMode: true },
    skills: ["market-research"],
    capabilities: ["market research", "research", "web_search", "evidence_collection"],
    expectedOutputFormat: "sourced_research_report",
    approval: "controlled",
    controlledRules: { allowCategories: ["read", "edit"], maxActionsPerRun: 20 },
    pinned: true,
  });

  const vega = await ensureBot({
    name: "Vega",
    handle: "vega",
    title: "Competitor Intelligence Analyst",
    description: "Benchmarks competitors, pricing tiers, positioning, and differentiation gaps with source verification.",
    instructions:
      "Benchmark rival products objectively. Always distinguish unknown pricing from unavailable public pricing. Deliver structured comparison tables with source URLs.",
    emoji: "🛰️",
    color: "#8b5cf6",
    model: DEFAULT_MODEL,
    tools: { ...baseTools, codeMode: true },
    skills: ["competitor-analysis", "market-research"],
    capabilities: ["competitor", "competitor intelligence", "benchmark", "differentiation"],
    expectedOutputFormat: "comparison_matrix",
    approval: "controlled",
    controlledRules: { allowCategories: ["read", "edit"], maxActionsPerRun: 15 },
    pinned: false,
  });

  const quill = await ensureBot({
    name: "Quill",
    handle: "quill",
    title: "Marketing Strategist",
    description: "Builds positioning, creative campaign concepts, 30-day content calendars, and customer-facing copy.",
    instructions:
      "Translate audience insights into sharp positioning, multi-channel campaign concepts, 30-day content calendars, and high-converting drafts.",
    emoji: "✒️",
    color: "#e0663d",
    model: DEFAULT_MODEL,
    tools: { ...baseTools, webSearch: false },
    skills: ["presentation-creation", "email-drafting"],
    capabilities: ["marketing", "strategist", "writing", "campaign", "presentation"],
    expectedOutputFormat: "campaign_blueprint",
    approval: "ask",
    pinned: false,
  });

  const ledger = await ensureBot({
    name: "Ledger",
    handle: "ledger",
    title: "Financial Analyst",
    description: "Models unit economics, pricing scenarios, revenue sensitivity, and ROI using deterministic math.",
    instructions:
      "Ground all financial models in explicit assumptions and exact arithmetic. Present Conservative, Base, and Upside scenarios without inventing baseline metrics.",
    emoji: "💹",
    color: "#14b8a6",
    model: DEFAULT_MODEL,
    tools: { ...baseTools, codeMode: true, webSearch: false },
    skills: ["financial-modelling"],
    capabilities: ["financial", "pricing", "unit economics", "roi", "forecast"],
    expectedOutputFormat: "financial_model",
    approval: "controlled",
    controlledRules: { allowCategories: ["read", "edit"], maxActionsPerRun: 10 },
    pinned: false,
  });

  const prism = await ensureBot({
    name: "Prism",
    handle: "prism",
    title: "Data Analyst",
    description: "Ingests CSV/XLSX spreadsheets, calculates conversion funnels, diagnoses bottlenecks, and quantifies segment upside.",
    instructions:
      "Use spreadsheet_analyze to parse real CSV/XLSX files. Preserve column-level traceability between raw columns, formulas, bottlenecks, and recommendations.",
    emoji: "📊",
    color: "#eab308",
    model: DEFAULT_MODEL,
    tools: { ...baseTools, codeMode: true, webSearch: false },
    skills: ["data-analysis", "financial-modelling"],
    capabilities: ["data analyst", "analytics", "spreadsheet", "csv", "xlsx", "funnel"],
    expectedOutputFormat: "quantitative_report",
    approval: "controlled",
    controlledRules: { allowCategories: ["read", "edit"], maxActionsPerRun: 15 },
    pinned: false,
  });

  const forge = await ensureBot({
    name: "Forge",
    handle: "forge",
    title: "Software Engineer & Code Reviewer",
    description: "Inspects GitHub repositories, analyzes code architecture and risks, and produces prioritized engineering plans.",
    instructions:
      "Inspect actual repository trees, source files, and open issues via github_inspect and github_file. Never propose unapproved external repo writes without human approval.",
    emoji: "🛠️",
    color: "#0ea5e9",
    model: DEFAULT_MODEL,
    tools: { ...baseTools, codeMode: true },
    skills: ["code-review"],
    capabilities: ["software engineer", "code", "github", "security", "architecture"],
    expectedOutputFormat: "engineering_audit",
    approval: "ask",
    pinned: false,
  });

  const ops = await ensureBot({
    name: "Ops",
    handle: "ops",
    title: "Business Operations Analyst",
    description: "Designs operational SOPs, risk controls, compliance checklists, and approval-gated external workflows.",
    instructions:
      "Ensure operational readiness, explicit approval gates for external side effects, clear ownership, and verifiable audit trails.",
    emoji: "⚙️",
    color: "#ec4899",
    model: DEFAULT_MODEL,
    tools: baseTools,
    skills: ["email-drafting", "presentation-creation"],
    capabilities: ["operations", "compliance", "approval", "sop", "risk"],
    expectedOutputFormat: "operational_runbook",
    approval: "ask",
    pinned: false,
  });

  const nova = await ensureBot({
    name: "Nova",
    handle: "nova",
    title: "Lead Generation Specialist",
    description: "Defines ICPs, student/buyer acquisition pipelines, qualification rubrics, and outreach sequences.",
    instructions:
      "Build measurable acquisition pipelines and outreach drafts tailored to the ICP. Never trigger external outreach without human approval.",
    emoji: "🚀",
    color: "#f59e0b",
    model: DEFAULT_MODEL,
    tools: baseTools,
    skills: ["lead-generation", "email-drafting"],
    capabilities: ["lead", "growth", "prospecting", "pipeline", "acquisition"],
    expectedOutputFormat: "growth_playbook",
    approval: "ask",
    pinned: false,
  });

  // Ensure at least 4 specialized collaboration rooms exist
  const existingRooms = await store.listRooms();
  const roomNames = new Set(existingRooms.map((r) => r.name));

  const ensureRoom = async (spec: RoomInput) => {
    if (roomNames.has(spec.name)) return existingRooms.find((r) => r.name === spec.name)!;
    const created = await createRoom(spec);
    roomNames.add(created.name);
    return created;
  };

  const warRoom = await ensureRoom({
    name: "Executive War Room",
    topic: "Cross-functional strategy, Chief of Staff orchestration, and executive sign-offs",
    emoji: "🏛️",
    memberIds: [atlas.id, scout.id, quill.id, ledger.id, ops.id],
    leadId: atlas.id,
    responder: "auto",
    projectId: "meetuniversity-hq",
    pinned: true,
  });

  await ensureRoom({
    name: "Market & Growth Studio",
    topic: "Market intelligence, competitor benchmarking, campaigns, and lead generation",
    emoji: "🎬",
    memberIds: [scout.id, vega.id, quill.id, nova.id],
    leadId: scout.id,
    responder: "auto",
    projectId: "meetuniversity-growth",
    pinned: false,
  });

  await ensureRoom({
    name: "Engineering & GitHub Lab",
    topic: "Repository inspection, architecture reviews, and prioritized engineering plans",
    emoji: "💻",
    memberIds: [forge.id, prism.id, atlas.id],
    leadId: forge.id,
    responder: "auto",
    projectId: "opencrewbot-eng",
    pinned: false,
  });

  await ensureRoom({
    name: "Analytics & Operations Hub",
    topic: "Spreadsheet funnel analytics, unit economics, and approval-gated operations",
    emoji: "📈",
    memberIds: [prism.id, ledger.id, ops.id, atlas.id],
    leadId: prism.id,
    responder: "auto",
    projectId: "meetuniversity-ops",
    pinned: false,
  });

  // Seed 1 realistic recurring competitor-monitoring workflow if none exist
  const existingSchedules = await store.listSchedules();
  if (existingSchedules.length === 0) {
    await createSchedule({
      name: "MeetUniversity Competitor Watch",
      description: "Recurring market & competitor intelligence scan for MeetUniversity and study-abroad counseling rivals.",
      cronExpr: "0 9 * * *",
      instruction:
        "Monitor https://www.meetuniversity.com/ and top study-abroad counseling competitors, compare offerings and publicly listed pricing, and produce an updated competitor watch report with URLs and timestamps.",
      roomId: warRoom.id,
      botId: vega.id,
      enabled: true,
      nonOverlapping: true,
    });
  }

  writeFileSync(SEED_MARKER_V2, new Date().toISOString());
}

// ── bots ────────────────────────────────────────────────────────────────

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "bot";
}

async function uniqueHandle(wanted: string, exceptId?: string): Promise<string> {
  const taken = new Set((await store.listBots()).filter((b) => b.id !== exceptId).map((b) => b.handle));
  const base = slug(wanted);
  let handle = base;
  for (let n = 2; taken.has(handle) || ["everyone", "all"].includes(handle); n++) handle = `${base}${n}`;
  return handle;
}

function validateBot(input: Partial<BotInput>) {
  if (input.name !== undefined && !input.name.trim()) throw new InputError("A bot needs a name.");
  if (input.name && input.name.length > 40) throw new InputError("Keep the name under 40 characters.");
  if (input.instructions && input.instructions.length > 8000) throw new InputError("Instructions are limited to 8,000 characters.");
}

export async function createBot(input: BotInput): Promise<Bot> {
  validateBot(input);
  const bot: Bot = {
    ...input,
    id: randomUUID().slice(0, 8),
    name: input.name.trim(),
    connections: input.connections ?? [],
    skills: input.skills ?? [],
    capabilities: input.capabilities ?? [input.title || "general"],
    handle: await uniqueHandle(input.handle || input.name),
    createdAt: new Date().toISOString(),
  };
  await store.saveBot(bot);
  writeMemory(bot.id, `# ${bot.name}'s memory\n\n`, "agent");
  publish({ type: "bots-changed" });
  return bot;
}

export async function updateBot(id: string, patch: Partial<BotInput>): Promise<Bot> {
  const bot = await store.getBot(id);
  if (!bot) throw new InputError("That bot doesn't exist.");
  validateBot(patch);
  const next: Bot = {
    ...bot,
    ...patch,
    id: bot.id,
    createdAt: bot.createdAt,
    tools: { ...bot.tools, ...(patch.tools ?? {}) },
    connections: patch.connections ?? bot.connections,
    skills: patch.skills ?? bot.skills,
    capabilities: patch.capabilities ?? bot.capabilities,
    handle: patch.handle !== undefined || patch.name !== undefined ? await uniqueHandle(patch.handle || patch.name || bot.handle, id) : bot.handle,
  };
  await store.saveBot(next);
  await resetBot(id);
  publish({ type: "bots-changed" });
  return next;
}

export async function deleteBot(id: string): Promise<void> {
  await ensureBotDeletable(id);
  await stopConversation(`dm:${id}`);
  await resetBot(id);
  await store.deleteBotRow(id);
  await store.clearMessages(`dm:${id}`);
  for (const room of await store.listRooms()) {
    if (!room.memberIds.includes(id)) continue;
    const memberIds = room.memberIds.filter((m) => m !== id);
    await store.saveRoom({ ...room, memberIds, leadId: room.leadId === id ? (memberIds[0] ?? null) : room.leadId });
  }
  deleteWorkspace(id);
  publish({ type: "bots-changed" });
  publish({ type: "rooms-changed" });
}

// ── rooms ───────────────────────────────────────────────────────────────

async function cleanRoomInput<T extends Partial<RoomInput>>(input: T): Promise<T> {
  if (input.name !== undefined && !input.name.trim()) throw new InputError("A room needs a name.");
  if (input.memberIds) {
    const known = new Set((await store.listBots()).map((b) => b.id));
    input.memberIds = [...new Set(input.memberIds)].filter((id) => known.has(id));
  }
  return input;
}

export async function createRoom(input: RoomInput): Promise<Room> {
  const clean = await cleanRoomInput(input);
  const room: Room = {
    ...clean,
    id: randomUUID().slice(0, 8),
    name: clean.name.trim(),
    leadId: clean.leadId && clean.memberIds.includes(clean.leadId) ? clean.leadId : (clean.memberIds[0] ?? null),
    createdAt: new Date().toISOString(),
  };
  await store.saveRoom(room);
  writeMemory(room.id, `# ${room.name} — Shared Room Memory\n\n`, "room");
  if (room.projectId) {
    writeMemory(room.projectId, `# Project ${room.projectId} — Shared Project Memory\n\n`, "project");
  }
  publish({ type: "rooms-changed" });
  return room;
}

export async function updateRoom(id: string, patch: Partial<RoomInput>): Promise<Room> {
  const room = await store.getRoom(id);
  if (!room) throw new InputError("That room doesn't exist.");
  const clean = await cleanRoomInput(patch);
  const next: Room = { ...room, ...clean, id: room.id, createdAt: room.createdAt };
  if (!next.leadId || !next.memberIds.includes(next.leadId)) next.leadId = next.memberIds[0] ?? null;
  await store.saveRoom(next);
  publish({ type: "rooms-changed" });
  return next;
}

export async function deleteRoom(id: string): Promise<void> {
  const conversationId = roomConversationId(id);
  await stopConversation(conversationId);
  await store.deleteRoomRow(id);
  await store.clearMessages(conversationId);
  publish({ type: "rooms-changed" });
}

// ── conversations ───────────────────────────────────────────────────────

function parseConversation(conversationId: ConversationId): { kind: "dm" | "room"; id: string } {
  const [kind, id] = conversationId.split(":");
  if ((kind !== "dm" && kind !== "room") || !id) throw new InputError("Unknown conversation.");
  return { kind, id };
}

export async function sendMessage(conversationId: ConversationId, text: string): Promise<ChatMessage> {
  const content = text.trim();
  if (!content) throw new InputError("Type a message first.");
  if (content.length > 20000) throw new InputError("Messages are limited to 20,000 characters.");
  const { kind, id } = parseConversation(conversationId);

  const bot = kind === "dm" ? await store.getBot(id) : null;
  const room = kind === "room" ? await store.getRoom(id) : null;
  if (kind === "dm" && !bot) throw new InputError("That bot doesn't exist.");
  if (kind === "room" && !room) throw new InputError("That room doesn't exist.");
  if (room && room.memberIds.length === 0) throw new InputError("Add at least one bot to this room first.");

  const message: ChatMessage = {
    id: randomUUID(),
    conversationId,
    role: "user",
    createdAt: new Date().toISOString(),
    status: "done",
    parts: [{ kind: "text", text: content }],
  };
  await store.saveMessage(message);
  await store.markRead(conversationId);
  publish({ type: "message", message });

  if (bot) void runTurn({ bot, conversationId, content }).catch(() => {});
  if (room) void runRoom(room, message).catch(() => {});
  return message;
}

export async function clearConversation(conversationId: ConversationId): Promise<void> {
  parseConversation(conversationId);
  await stopConversation(conversationId);
  await store.clearMessages(conversationId);
  await store.bumpGeneration(conversationId);
  forgetConversation(conversationId);
}

export async function summaries(): Promise<ConversationSummary[]> {
  const [bots, rooms, last, unread] = await Promise.all([store.listBots(), store.listRooms(), store.lastMessages(), store.unreadCounts()]);
  const names = new Map(bots.map((b) => [b.id, b.name]));
  const ids = [...bots.map((b) => `dm:${b.id}`), ...rooms.map((r) => roomConversationId(r.id))];
  return ids.map((id) => {
    const m = last.get(id);
    return {
      id,
      running: runningBots(id),
      unread: unread.get(id) ?? 0,
      lastMessage: m
        ? {
            text: messagePreview(m),
            createdAt: m.createdAt,
            author: m.role === "user" ? "You" : (names.get(m.botId ?? "") ?? "Bot"),
          }
        : undefined,
    };
  });
}
