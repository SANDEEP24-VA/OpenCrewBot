// Incremental, backward-compatible SQLite migrations for OpenCrewBot 2.0.
import type { Client } from "@libsql/client";

export interface Migration {
  version: number;
  name: string;
  statements: string[];
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "base_chat_tables",
    statements: [
      "CREATE TABLE IF NOT EXISTS bots (id TEXT PRIMARY KEY, data TEXT NOT NULL)",
      "CREATE TABLE IF NOT EXISTS rooms (id TEXT PRIMARY KEY, data TEXT NOT NULL)",
      `CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        data TEXT NOT NULL
      )`,
      "CREATE INDEX IF NOT EXISTS messages_by_conversation ON messages (conversation_id, created_at)",
      "CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, data TEXT NOT NULL)",
      `CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        generation INTEGER NOT NULL DEFAULT 0,
        last_read_at TEXT
      )`,
    ],
  },
  {
    version: 2,
    name: "durable_workflow_engine",
    statements: [
      `CREATE TABLE IF NOT EXISTS workflow_runs (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        objective TEXT NOT NULL,
        conversation_id TEXT,
        project_id TEXT,
        status TEXT NOT NULL,
        plan_json TEXT NOT NULL,
        final_output TEXT,
        error TEXT,
        origin TEXT NOT NULL DEFAULT 'manual',
        schedule_id TEXT,
        idempotency_key TEXT UNIQUE,
        created_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT,
        updated_at TEXT NOT NULL
      )`,
      "CREATE INDEX IF NOT EXISTS workflow_runs_status ON workflow_runs (status, created_at)",
      `CREATE TABLE IF NOT EXISTS workflow_tasks (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        task_key TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        assigned_bot_id TEXT NOT NULL,
        task_type TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 50,
        complexity TEXT NOT NULL DEFAULT 'medium',
        dependencies_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL,
        approval_required INTEGER NOT NULL DEFAULT 0,
        approval_status TEXT NOT NULL DEFAULT 'none',
        approval_id TEXT,
        retry_count INTEGER NOT NULL DEFAULT 0,
        max_retries INTEGER NOT NULL DEFAULT 2,
        timeout_ms INTEGER NOT NULL DEFAULT 60000,
        lease_owner TEXT,
        lease_expires_at TEXT,
        attempt_id TEXT,
        input_context TEXT,
        output TEXT,
        error TEXT,
        skills_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE (run_id, task_key)
      )`,
      "CREATE INDEX IF NOT EXISTS workflow_tasks_run ON workflow_tasks (run_id, status, priority)",
      "CREATE INDEX IF NOT EXISTS workflow_tasks_ready ON workflow_tasks (status, lease_expires_at)",
      `CREATE TABLE IF NOT EXISTS workflow_events (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        task_id TEXT,
        event_type TEXT NOT NULL,
        actor TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      )`,
      "CREATE INDEX IF NOT EXISTS workflow_events_run ON workflow_events (run_id, created_at)",
    ],
  },
  {
    version: 3,
    name: "approvals_and_security_audit",
    statements: [
      `CREATE TABLE IF NOT EXISTS approvals (
        id TEXT PRIMARY KEY,
        source_type TEXT NOT NULL,
        conversation_id TEXT,
        run_id TEXT,
        task_id TEXT,
        bot_id TEXT NOT NULL,
        tool_call_id TEXT,
        tool_name TEXT NOT NULL,
        category TEXT NOT NULL,
        action_preview TEXT NOT NULL,
        arguments_json TEXT NOT NULL DEFAULT '{}',
        risk_level TEXT NOT NULL DEFAULT 'medium',
        status TEXT NOT NULL,
        actor TEXT,
        reason TEXT,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        decided_at TEXT,
        executed_at TEXT
      )`,
      "CREATE INDEX IF NOT EXISTS approvals_status ON approvals (status, created_at)",
      "CREATE INDEX IF NOT EXISTS approvals_run ON approvals (run_id, task_id)",
      `CREATE TABLE IF NOT EXISTS approval_audit (
        id TEXT PRIMARY KEY,
        approval_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        actor TEXT NOT NULL,
        details_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      )`,
      "CREATE INDEX IF NOT EXISTS approval_audit_by_id ON approval_audit (approval_id, created_at)",
    ],
  },
  {
    version: 4,
    name: "collaboration_memory_schedules_usage",
    statements: [
      `CREATE TABLE IF NOT EXISTS delegations (
        id TEXT PRIMARY KEY,
        run_id TEXT,
        conversation_id TEXT,
        source_bot_id TEXT NOT NULL,
        target_bot_id TEXT NOT NULL,
        task_id TEXT,
        kind TEXT NOT NULL DEFAULT 'delegate',
        objective TEXT NOT NULL,
        context TEXT NOT NULL DEFAULT '',
        expected_output TEXT NOT NULL DEFAULT '',
        timeout_ms INTEGER NOT NULL DEFAULT 30000,
        depth INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL,
        response TEXT,
        error TEXT,
        created_at TEXT NOT NULL,
        completed_at TEXT
      )`,
      "CREATE INDEX IF NOT EXISTS delegations_by_run ON delegations (run_id, created_at)",
      "CREATE INDEX IF NOT EXISTS delegations_by_conv ON delegations (conversation_id, created_at)",
      `CREATE TABLE IF NOT EXISTS memory_records (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL,
        scope_id TEXT NOT NULL,
        section TEXT NOT NULL DEFAULT 'General',
        content TEXT NOT NULL,
        author_type TEXT NOT NULL,
        author_id TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        source_task_id TEXT,
        source_conversation_id TEXT,
        supersedes_id TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        edited INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      "CREATE INDEX IF NOT EXISTS memory_records_scope ON memory_records (scope, scope_id, status, created_at)",
      `CREATE TABLE IF NOT EXISTS schedules (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        cron_expr TEXT,
        interval_ms INTEGER,
        instruction TEXT NOT NULL,
        room_id TEXT,
        bot_id TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        non_overlapping INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'active',
        last_run_id TEXT,
        last_run_at TEXT,
        next_run_at TEXT,
        last_status TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS model_usage_logs (
        id TEXT PRIMARY KEY,
        run_id TEXT,
        task_id TEXT,
        conversation_id TEXT,
        bot_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        model_id TEXT NOT NULL,
        requested_model TEXT NOT NULL,
        fallback_used INTEGER NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        cost_usd REAL,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'ok',
        error TEXT,
        created_at TEXT NOT NULL
      )`,
      "CREATE INDEX IF NOT EXISTS model_usage_by_time ON model_usage_logs (created_at)",
    ],
  },
  {
    version: 5,
    name: "approval_action_fingerprint",
    statements: [
      "ALTER TABLE approvals ADD COLUMN action_fingerprint TEXT",
    ],
  },
  {
    version: 6,
    name: "operation_idempotency",
    statements: [
      `CREATE TABLE IF NOT EXISTS operation_idempotency (
        key TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'in_progress',
        result_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
    ],
  },
  {
    // Effectively-once side effects: rich operation lifecycle + transactional outbox.
    version: 7,
    name: "effectively_once_operations_outbox",
    statements: [
      // CREATED | CLAIMED | EXECUTING | SUCCEEDED | FAILED | OUTCOME_UNKNOWN | RECONCILIATION_REQUIRED
      // (legacy statuses in_progress/done from operation_idempotency v6 remain readable)
      "ALTER TABLE operation_idempotency ADD COLUMN operation_status TEXT",
      "ALTER TABLE operation_idempotency ADD COLUMN provider_op_id TEXT",
      "ALTER TABLE operation_idempotency ADD COLUMN response_json TEXT",
      "ALTER TABLE operation_idempotency ADD COLUMN lease_owner TEXT",
      "ALTER TABLE operation_idempotency ADD COLUMN lease_expires_at TEXT",
      "ALTER TABLE operation_idempotency ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE operation_idempotency ADD COLUMN last_error TEXT",
      "ALTER TABLE operation_idempotency ADD COLUMN reconciliation_json TEXT",
      `CREATE TABLE IF NOT EXISTS outbox (
        id TEXT PRIMARY KEY,
        operation_key TEXT NOT NULL,
        topic TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'PENDING',  -- PENDING | SENT | FAILED
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT
      )`,
      "CREATE INDEX IF NOT EXISTS outbox_status ON outbox (status, created_at)",
      "CREATE INDEX IF NOT EXISTS outbox_op ON outbox (operation_key)",
    ],
  },
  {
    // Controlled Access: concurrency-safe per-run action budgets.
    version: 8,
    name: "controlled_access_action_budgets",
    statements: [
      `CREATE TABLE IF NOT EXISTS action_budgets (
        scope_key TEXT PRIMARY KEY,          -- e.g. run:<runId> or bot:<botId>
        used INTEGER NOT NULL DEFAULT 0,
        max_actions INTEGER NOT NULL DEFAULT 15,
        window_started_at TEXT NOT NULL,
        window_ms INTEGER NOT NULL DEFAULT 0, -- 0 = no time window
        updated_at TEXT NOT NULL
      )`,
    ],
  },
  {
    // Secure single-owner authentication: server-side sessions + persisted rate limiting.
    version: 9,
    name: "auth_sessions_rate_limits",
    statements: [
      `CREATE TABLE IF NOT EXISTS auth_sessions (
        id TEXT PRIMARY KEY,                 -- session nonce (never the raw token)
        subject TEXT NOT NULL,               -- owner username
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        revoked_at TEXT,
        last_seen_at TEXT,
        ip TEXT,
        user_agent TEXT
      )`,
      "CREATE INDEX IF NOT EXISTS auth_sessions_subject ON auth_sessions (subject, revoked_at)",
      `CREATE TABLE IF NOT EXISTS auth_rate_limits (
        key TEXT PRIMARY KEY,                -- e.g. login:<ip>
        count INTEGER NOT NULL DEFAULT 0,
        reset_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
    ],
  },
];

export const CURRENT_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

export async function runMigrations(db: Client): Promise<number[]> {
  await db.execute("PRAGMA journal_mode = WAL");
  await db.execute("PRAGMA busy_timeout = 5000");
  await db.execute(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )`,
  );
  const existing = await db.execute("SELECT version FROM schema_migrations");
  const applied = new Set(existing.rows.map((r) => Number(r.version)));
  const newlyApplied: number[] = [];

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    await db.batch(
      [
        ...migration.statements,
        {
          sql: "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
          args: [migration.version, migration.name, new Date().toISOString()],
        },
      ],
      "write",
    );
    newlyApplied.push(migration.version);
  }
  return newlyApplied;
}
