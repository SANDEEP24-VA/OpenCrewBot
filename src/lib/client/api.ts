import type {
  AppStatus,
  ApprovalAuditEntry,
  ApprovalRequest,
  Bot,
  BotInput,
  ChatMessage,
  ComposioApp,
  ConnectionsState,
  ConversationId,
  ConversationSummary,
  ExecutionPlan,
  IntegrationHealth,
  McpServer,
  MemoryRecord,
  MemoryScope,
  ModelOption,
  ModelUsageEntry,
  Room,
  RoomInput,
  ScheduledWorkflow,
  SkillManifest,
  WorkflowRun,
  WorkflowRunDetails,
} from "@/lib/shared/types";

async function call<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: init?.json !== undefined ? { "Content-Type": "application/json" } : init?.headers,
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

const conv = (id: ConversationId) => `/api/conversations/${encodeURIComponent(id)}`;

export interface Bootstrap {
  status: AppStatus;
  bots: Bot[];
  rooms: Room[];
  conversations: ConversationSummary[];
  models: ModelOption[];
  liveViews: Record<string, string>;
}

export const api = {
  bootstrap: () => call<Bootstrap>("/api/bootstrap"),
  models: (refresh = false) => call<{ models: ModelOption[] }>(`/api/models${refresh ? "?refresh=1" : ""}`),
  createBot: (input: BotInput) => call<{ bot: Bot }>("/api/bots", { method: "POST", json: input }),
  updateBot: (id: string, patch: Partial<BotInput>) => call<{ bot: Bot }>(`/api/bots/${id}`, { method: "PATCH", json: patch }),
  deleteBot: (id: string) => call(`/api/bots/${id}`, { method: "DELETE" }),
  previewFactoryBot: (prompt: string) => call<{ config: BotInput; source: string; warnings: string[] }>("/api/agents/factory", { method: "POST", json: { prompt, create: false } }),
  createFactoryBot: (prompt: string) => call<{ config: BotInput; bot: Bot; source: string }>("/api/agents/factory", { method: "POST", json: { prompt, create: true } }),
  getMemory: (id: string) => call<{ content: string; path: string; limit: { lines: number; bytes: number }; records?: MemoryRecord[] }>(`/api/bots/${id}/memory`),
  saveMemory: (id: string, content: string) => call<{ content: string }>(`/api/bots/${id}/memory`, { method: "PUT", json: { content } }),
  getScopedMemory: (scope: MemoryScope, scopeId: string) =>
    call<{ scope: MemoryScope; scopeId: string; path: string; content: string; records: MemoryRecord[] }>(
      `/api/memory?scope=${encodeURIComponent(scope)}&scopeId=${encodeURIComponent(scopeId)}`,
    ),
  saveScopedMemory: (payload: { scope: MemoryScope; scopeId: string; content?: string; note?: string; section?: string; reason?: string }) =>
    call<{ content?: string; markdown?: string }>("/api/memory", { method: "PUT", json: payload }),
  createRoom: (input: RoomInput) => call<{ room: Room }>("/api/rooms", { method: "POST", json: input }),
  updateRoom: (id: string, patch: Partial<RoomInput>) => call<{ room: Room }>(`/api/rooms/${id}`, { method: "PATCH", json: patch }),
  deleteRoom: (id: string) => call(`/api/rooms/${id}`, { method: "DELETE" }),
  messages: (id: ConversationId) => call<{ messages: ChatMessage[]; running: string[] }>(`${conv(id)}/messages`),
  send: (id: ConversationId, text: string) => call<{ message: ChatMessage }>(`${conv(id)}/messages`, { method: "POST", json: { text } }),
  approve: (id: ConversationId, botId: string, toolCallId: string, approve: boolean) =>
    call(`${conv(id)}/approval`, { method: "POST", json: { botId, toolCallId, approve } }),
  answer: (id: ConversationId, botId: string, toolCallId: string, answer: string) =>
    call(`${conv(id)}/answer`, { method: "POST", json: { botId, toolCallId, answer } }),
  stop: (id: ConversationId) => call(`${conv(id)}/stop`, { method: "POST" }),
  clear: (id: ConversationId) => call(`${conv(id)}/clear`, { method: "POST" }),
  read: (id: ConversationId) => call(`${conv(id)}/read`, { method: "POST" }),
  connections: () => call<ConnectionsState>("/api/connections"),
  searchApps: (q: string) => call<{ apps: ComposioApp[] }>(`/api/connections/composio/search?q=${encodeURIComponent(q)}`),
  connectApp: (slug: string) => call<{ redirectUrl: string }>("/api/connections/composio/connect", { method: "POST", json: { slug } }),
  disconnectApp: (slug: string) => call("/api/connections/composio/disconnect", { method: "POST", json: { slug } }),
  connectionsChanged: () => call("/api/connections/changed", { method: "POST" }),
  addMcpServer: (input: { name: string; url: string; token?: string; headers?: Record<string, string> }) =>
    call<{ server: McpServer }>("/api/connections/mcp", { method: "POST", json: input }),
  removeMcpServer: (id: string) => call(`/api/connections/mcp/${id}`, { method: "DELETE" }),
  testMcpServer: (id: string) => call<{ tools: number }>(`/api/connections/mcp/${id}/test`, { method: "POST" }),
  // OpenCrewBot 2.0 endpoints
  listWorkflows: () => call<{ runs: WorkflowRun[] }>("/api/workflows"),
  planWorkflow: (instruction: string) => call<{ plan: ExecutionPlan }>("/api/workflows", { method: "POST", json: { instruction, planOnly: true } }),
  startWorkflow: (payload: { instruction: string; title?: string; projectId?: string; wait?: boolean }) =>
    call<WorkflowRunDetails>("/api/workflows", { method: "POST", json: payload }),
  getWorkflow: (id: string) => call<WorkflowRunDetails>(`/api/workflows/${id}`),
  workflowAction: (id: string, payload: { action: "resume" | "inject" | "cancel"; instruction?: string; cancelPendingKeys?: string[]; reason?: string }) =>
    call<WorkflowRunDetails>(`/api/workflows/${id}`, { method: "POST", json: payload }),
  listApprovals: () => call<{ approvals: ApprovalRequest[]; audit: ApprovalAuditEntry[] }>("/api/approvals"),
  decideApproval: (id: string, decision: "approved" | "rejected" | "cancelled", reason?: string) =>
    call<{ approval: ApprovalRequest }>(`/api/approvals/${id}`, { method: "POST", json: { decision, reason } }),
  listSkills: () => call<{ skills: SkillManifest[] }>("/api/skills"),
  discoverSkills: (task: string) => call<{ skills: SkillManifest[] }>("/api/skills", { method: "POST", json: { task } }),
  listSchedules: () => call<{ schedules: ScheduledWorkflow[] }>("/api/schedules"),
  createSchedule: (payload: { name: string; description?: string; cronExpr?: string; intervalMs?: number; instruction: string; roomId?: string }) =>
    call<{ schedule: ScheduledWorkflow }>("/api/schedules", { method: "POST", json: payload }),
  scheduleAction: (id: string, action: "pause" | "resume" | "trigger") =>
    call<{ schedule: ScheduledWorkflow; run?: WorkflowRunDetails }>(`/api/schedules/${id}`, { method: "POST", json: { action } }),
  deleteSchedule: (id: string) => call(`/api/schedules/${id}`, { method: "DELETE" }),
  integrationHealth: (probe = false) => call<{ integrations: IntegrationHealth[] }>(`/api/integrations/health${probe ? "?probe=1" : ""}`),
  usageStats: () =>
    call<{
      logs: ModelUsageEntry[];
      totals: { calls: number; inputTokens: number; outputTokens: number; fallbacks: number; knownCostUsd: number };
      ollamaModels: ModelOption[];
      modelCount: number;
    }>("/api/usage"),
  analyzeSpreadsheet: (file?: File) => {
    if (file) {
      const form = new FormData();
      form.append("file", file);
      return call<{ analysis: import("@/lib/server/spreadsheet").FunnelAnalysisResult }>("/api/analytics/spreadsheet", { method: "POST", body: form });
    }
    return call<{ analysis: import("@/lib/server/spreadsheet").FunnelAnalysisResult }>("/api/analytics/spreadsheet", {
      method: "POST",
      json: { useSample: true },
    });
  },
  runDemo: (demoId: string, repo?: string) =>
    call<{ result: import("@/lib/server/demos").DemoExecutionResult }>("/api/demos", { method: "POST", json: { demoId, repo } }),
};
