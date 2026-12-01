// Types shared by the server and the browser. Everything here is plain JSON.

export type ApprovalMode = "ask" | "controlled" | "full";

export interface BotTools {
  /** Tavily search, extract and crawl. */
  webSearch: boolean;
  /** Read and update persistent Markdown memory. */
  memory: boolean;
  /** Let the model write one TypeScript function that calls several tools at once. */
  codeMode: boolean;
  /** A real browser (Playwright / Browserbase) the bot can drive. */
  browser: boolean;
  /** The bot may stop and ask you a question with a card in chat. */
  askUser: boolean;
}

export interface ControlledAccessRules {
  /** Tool categories automatically permitted in controlled mode (e.g., ["read", "edit"]). */
  allowCategories: string[];
  /** Optional allowlist of hosts for HTTP/MCP calls (checked against resolved destination). */
  allowedHosts?: string[];
  /** Max sensitive/external calls per run before escalating to ask. */
  maxActionsPerRun?: number;
  /** Optional allowlist of integrations (e.g. ["github","mcp:<id>","composio:<app>"]). Others are HARD-DENIED. */
  allowedIntegrations?: string[];
  /** Optional allowlist of resource scopes (e.g. ["owner/repo","org/*","memory:self"]). Others escalate/deny. */
  allowedResourceScopes?: string[];
  /** Optional allowlist of tool names. Others are HARD-DENIED when set. */
  allowedTools?: string[];
  /** Optional hard-deny list of tool names. */
  prohibitedTools?: string[];
  /** Optional hard-deny list of action categories. */
  prohibitedCategories?: string[];
  /** Time limit for controlled access in ms from grant; after expiry escalate. */
  timeLimitMs?: number;
  /** Wall-clock epoch ms when controlled access was granted (for timeLimitMs). */
  grantedAtMs?: number;
  /** Optional total budget (actions) across the whole controlled grant. */
  totalBudget?: number;
}

export interface Bot {
  id: string;
  name: string;
  /** Lowercase handle used for @mentions in rooms. */
  handle: string;
  title: string;
  description: string;
  instructions: string;
  emoji: string;
  color: string;
  model: string;
  /** Optional ordered fallback model ids. */
  fallbackModels?: string[];
  /** Enable task-based dynamic model routing for this bot. */
  autoRouteModel?: boolean;
  tools: BotTools;
  /** Connection ids this bot may use: `composio:<toolkit>` or `mcp:<serverId>`. */
  connections: string[];
  /** Registered skill IDs available to this agent. */
  skills: string[];
  /** Structured capability tags used by Chief of Staff & Dynamic Agent Factory. */
  capabilities: string[];
  /** Expected output format contract (e.g., "markdown_report", "structured_json", "table_and_brief"). */
  expectedOutputFormat?: string;
  approval: ApprovalMode;
  controlledRules?: ControlledAccessRules;
  pinned: boolean;
  createdAt: string;
}

export type BotInput = Omit<Bot, "id" | "createdAt" | "handle" | "connections" | "skills" | "capabilities"> & {
  handle?: string;
  connections?: string[];
  skills?: string[];
  capabilities?: string[];
};

export type RoomResponder = "auto" | "lead" | "everyone";

export interface Room {
  id: string;
  name: string;
  topic: string;
  emoji: string;
  memberIds: string[];
  leadId: string | null;
  responder: RoomResponder;
  /** Optional project namespace for shared project memory isolation. */
  projectId?: string;
  pinned: boolean;
  createdAt: string;
}

export type RoomInput = Omit<Room, "id" | "createdAt">;

/** `dm:<botId>` or `room:<roomId>`. */
export type ConversationId = string;

export interface Source {
  title: string;
  url: string;
  fetchedAt?: string;
}

export type ToolStatus = "running" | "awaiting-approval" | "done" | "error" | "denied";

export type Part =
  | { kind: "text"; text: string }
  | { kind: "reasoning"; text: string }
  | {
      kind: "tool";
      toolCallId: string;
      name: string;
      label: string;
      detail?: string;
      status: ToolStatus;
      preview?: string;
      sources?: Source[];
    }
  | {
      kind: "question";
      toolCallId: string;
      question: string;
      options: { label: string; description?: string }[];
      answer?: string;
    };

export type MessageStatus = "streaming" | "done" | "error" | "stopped";

export interface RouteNote {
  by: "mention" | "jev" | "lead" | "everyone" | "handoff" | "chief_of_staff";
  confidence?: number;
}

export interface ChatMessage {
  id: string;
  conversationId: ConversationId;
  role: "user" | "bot" | "notice";
  botId?: string;
  createdAt: string;
  status: MessageStatus;
  parts: Part[];
  model?: string;
  usage?: { input: number; output: number; costUsd: number | null };
  route?: RouteNote;
  error?: string;
}

export interface ConversationSummary {
  id: ConversationId;
  lastMessage?: { text: string; createdAt: string; author: string };
  running: string[];
  unread: number;
}

export type ModelProviderKind = "nebius" | "ollama" | "openai-compatible" | "mock";

export interface ModelOption {
  id: string;
  label: string;
  provider: string;
  providerKind?: ModelProviderKind;
  context: number;
  tools: boolean;
  reasoning: boolean;
  vision: boolean;
  inputPerM: number | null;
  outputPerM: number | null;
  live: boolean;
  local?: boolean;
}

export interface AppStatus {
  mock: boolean;
  keys: {
    nebius: boolean;
    tavily: boolean;
    jev: boolean;
    browserbase: boolean;
    composio: boolean;
    github: boolean;
    ollama: boolean;
    openaiCompatible: boolean;
  };
  dataDir: string;
}

// ── Phase 1: Chief of Staff & Durable Execution Engine ──────────────────

export type WorkflowRunStatus =
  | "PLANNING"
  | "RUNNING"
  | "WAITING_FOR_APPROVAL"
  | "PAUSED"
  | "SUCCEEDED"
  | "FAILED"
  | "CANCELLED";

export type TaskStatus =
  | "PENDING"
  | "BLOCKED"
  | "READY"
  | "RUNNING"
  | "WAITING_FOR_APPROVAL"
  | "SUCCEEDED"
  | "FAILED"
  | "CANCELLED";

export type TaskComplexity = "low" | "medium" | "high";

export interface PlanTaskSpec {
  taskKey: string;
  title: string;
  description: string;
  assignedBotId: string;
  taskType: string;
  priority: number;
  complexity: TaskComplexity;
  dependencies: string[];
  approvalRequired: boolean;
  approvalReason?: string;
  expectedOutput?: string;
  skills?: string[];
  timeoutMs?: number;
}

export interface ExecutionPlan {
  objective: string;
  constraints: string[];
  deliverables: string[];
  requiredCapabilities: string[];
  plannerSource: "model" | "heuristic" | "repaired";
  tasks: PlanTaskSpec[];
}

export interface WorkflowRun {
  id: string;
  title: string;
  objective: string;
  conversationId?: ConversationId;
  projectId?: string;
  status: WorkflowRunStatus;
  plan: ExecutionPlan;
  finalOutput?: string;
  error?: string;
  origin: "manual" | "chat" | "schedule" | "api" | "demo";
  scheduleId?: string;
  idempotencyKey?: string;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  updatedAt: string;
}

export interface WorkflowTask {
  id: string;
  runId: string;
  taskKey: string;
  title: string;
  description: string;
  assignedBotId: string;
  taskType: string;
  priority: number;
  complexity: TaskComplexity;
  dependencies: string[];
  status: TaskStatus;
  approvalRequired: boolean;
  approvalStatus: "none" | "pending" | "approved" | "rejected" | "expired";
  approvalId?: string;
  retryCount: number;
  maxRetries: number;
  timeoutMs: number;
  leaseOwner?: string;
  leaseExpiresAt?: string;
  attemptId?: string;
  inputContext?: string;
  output?: string;
  error?: string;
  skills: string[];
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  updatedAt: string;
}

export interface WorkflowEvent {
  id: string;
  runId: string;
  taskId?: string;
  eventType: string;
  actor: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface WorkflowRunDetails {
  run: WorkflowRun;
  tasks: WorkflowTask[];
  events: WorkflowEvent[];
  approvals: ApprovalRequest[];
  delegations: DelegationRecord[];
}

// ── Phase 3: Multi-Agent Collaboration ──────────────────────────────────

export type DelegationStatus = "PENDING" | "RUNNING" | "COMPLETED" | "FAILED" | "REJECTED" | "CANCELLED";

export interface DelegationRecord {
  id: string;
  runId?: string;
  conversationId?: ConversationId;
  sourceBotId: string;
  targetBotId: string;
  taskId?: string;
  kind: "delegate" | "question" | "evidence" | "challenge" | "verification";
  objective: string;
  context: string;
  expectedOutput: string;
  timeoutMs: number;
  depth: number;
  status: DelegationStatus;
  response?: string;
  error?: string;
  createdAt: string;
  completedAt?: string;
}

// ── Phase 4: Persistent Memory with Provenance ──────────────────────────

export type MemoryScope = "agent" | "room" | "project";

export interface MemoryRecord {
  id: string;
  scope: MemoryScope;
  scopeId: string;
  section: string;
  content: string;
  authorType: "user" | "bot" | "system";
  authorId: string;
  reason: string;
  sourceTaskId?: string;
  sourceConversationId?: string;
  supersedesId?: string;
  status: "active" | "superseded" | "deleted";
  edited: boolean;
  createdAt: string;
  updatedAt: string;
}

// ── Phase 5: Reusable Skills ────────────────────────────────────────────

export interface SkillManifest {
  id: string;
  name: string;
  category: string;
  description: string;
  requiredCapabilities: string[];
  inputs: Record<string, { type: string; description: string; required?: boolean }>;
  outputSchema: Record<string, string>;
  tools: string[];
  instructions: string;
  permissions: ApprovalMode[];
  validationRules: string[];
}

// ── Phase 6: Approvals & Security ───────────────────────────────────────

export type ApprovalStatus = "pending" | "approved" | "rejected" | "expired" | "cancelled";
export type RiskLevel = "low" | "medium" | "high";

export interface ApprovalRequest {
  id: string;
  sourceType: "tool_call" | "workflow_task" | "external_write";
  conversationId?: ConversationId;
  runId?: string;
  taskId?: string;
  botId: string;
  toolCallId?: string;
  toolName: string;
  category: string;
  actionPreview: string;
  argumentsJson: string;
  /** SHA-256 over the canonical action; execution must match. */
  actionFingerprint?: string;
  riskLevel: RiskLevel;
  status: ApprovalStatus;
  actor?: string;
  reason?: string;
  expiresAt: string;
  createdAt: string;
  decidedAt?: string;
  executedAt?: string;
}

export interface ApprovalAuditEntry {
  id: string;
  approvalId: string;
  eventType: string;
  actor: string;
  details: Record<string, unknown>;
  createdAt: string;
}

// ── Phase 8: Scheduled Workflows ────────────────────────────────────────

export interface ScheduledWorkflow {
  id: string;
  name: string;
  description: string;
  cronExpr?: string;
  intervalMs?: number;
  instruction: string;
  roomId?: string;
  botId?: string;
  enabled: boolean;
  nonOverlapping: boolean;
  status: "active" | "paused" | "error";
  lastRunId?: string;
  lastRunAt?: string;
  nextRunAt?: string;
  lastStatus?: string;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

// ── Phase 9: Model Usage & Routing ──────────────────────────────────────

export interface ModelUsageEntry {
  id: string;
  runId?: string;
  taskId?: string;
  conversationId?: ConversationId;
  botId: string;
  provider: string;
  modelId: string;
  requestedModel: string;
  fallbackUsed: boolean;
  inputTokens: number;
  outputTokens: number;
  costUsd: number | null;
  latencyMs: number;
  status: "ok" | "error";
  error?: string;
  createdAt: string;
}

// ── Phase 7: Integrations & Business Analytics ──────────────────────────

export interface IntegrationHealth {
  id: string;
  name: string;
  kind: "github" | "mcp" | "web_intel" | "tavily" | "browserbase" | "composio" | "jev";
  configured: boolean;
  liveVerified: boolean;
  mode: "LIVE_VERIFIED" | "PUBLIC_LIVE" | "CONFIGURED_NOT_VERIFIED" | "UNCONFIGURED" | "ERROR" | "MOCKED" | "live" | "public_live" | "unconfigured" | "error";
  details: string;
  lastCheckedAt?: string;
}

/** Events the server pushes to the browser over one SSE stream. */
export type ServerEvent =
  | { type: "message"; message: ChatMessage }
  | { type: "delta"; conversationId: ConversationId; messageId: string; partIndex: number; kind: "text" | "reasoning"; delta: string }
  | { type: "running"; conversationId: ConversationId; botIds: string[] }
  | { type: "bots-changed" }
  | { type: "rooms-changed" }
  | { type: "memory-changed"; botId: string; scope?: MemoryScope; scopeId?: string }
  /** A bot's Browserbase live view opened (url) or closed (null). */
  | { type: "browser-session"; botId: string; liveUrl: string | null }
  | { type: "connections-changed" }
  | { type: "workflow-updated"; runId: string; status: WorkflowRunStatus }
  | { type: "task-updated"; runId: string; taskId: string; status: TaskStatus }
  | { type: "approval-updated"; approvalId: string; status: ApprovalStatus }
  | { type: "delegation-updated"; delegationId: string; status: DelegationStatus }
  | { type: "schedule-updated"; scheduleId: string; status: string };

/** An app from Composio's catalog, with this install's connection state. */
export interface ComposioApp {
  slug: string;
  name: string;
  logo?: string;
  connected: boolean;
}

/** A remote MCP server you added. The token never leaves the server. */
export interface McpServer {
  id: string;
  name: string;
  url: string;
  hasToken: boolean;
  headerNames: string[];
}

export interface ConnectionsState {
  composio: { enabled: boolean; apps: ComposioApp[]; error?: string };
  mcpServers: McpServer[];
}

/** Something a bot can be given access to. */
export interface ConnectionOption {
  id: string;
  name: string;
  kind: "composio" | "mcp";
  logo?: string;
}
