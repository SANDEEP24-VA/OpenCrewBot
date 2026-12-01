// Effectively-once side-effect handling on top of SQLite `operation_idempotency`.
//
// HONEST GUARANTEES (see docs/task-execution.md):
//   - We DO NOT claim universal exactly-once. The base execution engine is at-least-once.
//   - Supported side effects are made idempotent/recoverable: stable operation keys,
//     atomic claims, durable result persistence, ambiguous-timeout handling, reconciliation,
//     transactional outbox, recovery workers, and (where providers support it) provider
//     idempotency keys. Unsupported provider guarantees are explicitly disclosed.
//
// Operation lifecycle:
//   CREATED -> CLAIMED -> EXECUTING -> SUCCEEDED
//                              \-> FAILED
//                              \-> OUTCOME_UNKNOWN -> RECONCILIATION_REQUIRED -> SUCCEEDED/FAILED
import { randomUUID } from "node:crypto";
import { db } from "./db";
import { InputError } from "./errors";

export type OperationStatus =
  | "CREATED"
  | "CLAIMED"
  | "EXECUTING"
  | "SUCCEEDED"
  | "FAILED"
  | "OUTCOME_UNKNOWN"
  | "RECONCILIATION_REQUIRED";

/** Terminal states never re-execute. */
const TERMINAL: ReadonlySet<OperationStatus> = new Set(["SUCCEEDED", "FAILED"]);

const DEFAULT_LEASE_MS = 60_000;

export interface OperationRecord {
  key: string;
  kind: string;
  status: OperationStatus;
  providerOpId?: string;
  result?: unknown;
  response?: unknown;
  attempts: number;
  lastError?: string;
  reconciliation?: unknown;
  leaseOwner?: string;
  leaseExpiresAt?: string;
}

function rowToRecord(r: Record<string, unknown>): OperationRecord {
  const legacy = String(r.status ?? "");
  // Map legacy v6 statuses onto the richer lifecycle for reads.
  const status = (r.operation_status ? String(r.operation_status) : legacyToStatus(legacy)) as OperationStatus;
  return {
    key: String(r.key),
    kind: String(r.kind),
    status,
    providerOpId: r.provider_op_id ? String(r.provider_op_id) : undefined,
    result: r.result_json ? safeParse(String(r.result_json)) : undefined,
    response: r.response_json ? safeParse(String(r.response_json)) : undefined,
    attempts: Number(r.attempts ?? 0),
    lastError: r.last_error ? String(r.last_error) : undefined,
    reconciliation: r.reconciliation_json ? safeParse(String(r.reconciliation_json)) : undefined,
    leaseOwner: r.lease_owner ? String(r.lease_owner) : undefined,
    leaseExpiresAt: r.lease_expires_at ? String(r.lease_expires_at) : undefined,
  };
}

function legacyToStatus(s: string): OperationStatus {
  if (s === "done") return "SUCCEEDED";
  if (s === "in_progress") return "EXECUTING";
  return "CREATED";
}

function safeParse(s: string): unknown {
  try { return JSON.parse(s); } catch { return undefined; }
}

export async function getOperation(key: string): Promise<OperationRecord | undefined> {
  const rows = await (await db()).execute({ sql: "SELECT * FROM operation_idempotency WHERE key = ?", args: [key] });
  return rows.rows.length ? rowToRecord(rows.rows[0] as Record<string, unknown>) : undefined;
}

/**
 * Atomically claim an operation. Only one caller wins for a not-yet-terminal,
 * not-currently-leased key. Returns the claim outcome.
 */
export async function claimOperation(
  key: string,
  kind: string,
  owner: string,
  leaseMs = DEFAULT_LEASE_MS,
): Promise<{ claimed: boolean; record?: OperationRecord; alreadyTerminal?: boolean }> {
  const client = await db();
  const now = new Date();
  const nowIso = now.toISOString();
  const leaseExpiresAt = new Date(now.getTime() + leaseMs).toISOString();

  // Insert-if-absent as CREATED then transition to CLAIMED atomically.
  await client.execute({
    sql: `INSERT INTO operation_idempotency (key, kind, status, operation_status, created_at, updated_at)
          VALUES (?, ?, 'in_progress', 'CREATED', ?, ?) ON CONFLICT(key) DO NOTHING`,
    args: [key, kind, nowIso, nowIso],
  });

  const existing = await getOperation(key);
  if (existing && TERMINAL.has(existing.status)) return { claimed: false, record: existing, alreadyTerminal: true };
  // OUTCOME_UNKNOWN / RECONCILIATION_REQUIRED never auto re-execute.
  if (existing && (existing.status === "OUTCOME_UNKNOWN" || existing.status === "RECONCILIATION_REQUIRED")) {
    return { claimed: false, record: existing };
  }

  const res = await client.execute({
    sql: `UPDATE operation_idempotency
          SET operation_status = 'CLAIMED', lease_owner = ?, lease_expires_at = ?, attempts = attempts + 1, updated_at = ?
          WHERE key = ?
            AND (operation_status IS NULL OR operation_status NOT IN ('SUCCEEDED','FAILED','OUTCOME_UNKNOWN','RECONCILIATION_REQUIRED'))
            AND (lease_expires_at IS NULL OR lease_expires_at <= ? OR lease_owner = ?)`,
    args: [owner, leaseExpiresAt, nowIso, key, nowIso, owner],
  });
  if (res.rowsAffected !== 1) return { claimed: false, record: await getOperation(key) };
  return { claimed: true, record: await getOperation(key) };
}

export async function markExecuting(key: string, owner: string): Promise<void> {
  await (await db()).execute({
    sql: `UPDATE operation_idempotency SET operation_status='EXECUTING', status='in_progress', updated_at=? WHERE key=? AND lease_owner=?`,
    args: [new Date().toISOString(), key, owner],
  });
}

export async function markSucceeded(key: string, owner: string, result: unknown, providerOpId?: string): Promise<void> {
  const client = await db();
  const nowIso = new Date().toISOString();
  // Transactional outbox: operation success + outbox event in ONE atomic DB write.
  await client.batch([
    { sql: `UPDATE operation_idempotency
          SET operation_status='SUCCEEDED', status='done', result_json=?, response_json=?, provider_op_id=?,
              lease_owner=NULL, lease_expires_at=NULL, last_error=NULL, updated_at=?
          WHERE key=? AND (lease_owner=? OR lease_owner IS NULL)`, args: [JSON.stringify(result ?? null), JSON.stringify(result ?? null), providerOpId ?? null, nowIso, key, owner] },
    { sql: `INSERT INTO outbox (id, operation_key, topic, payload_json, status, created_at, updated_at) VALUES (?, ?, 'operation.succeeded', ?, 'PENDING', ?, ?)`,
      args: [`ob-${randomUUID().slice(0, 12)}`, key, JSON.stringify({ key, providerOpId: providerOpId ?? null }), nowIso, nowIso] },
  ], 'write');
}

export async function markFailed(key: string, owner: string, error: string): Promise<void> {
  await (await db()).execute({
    sql: `UPDATE operation_idempotency SET operation_status='FAILED', last_error=?, lease_owner=NULL, lease_expires_at=NULL, updated_at=? WHERE key=?`,
    args: [error.slice(0, 2000), new Date().toISOString(), key],
  });
}

/** Ambiguous result: external effect MAY have happened; never blindly retry. */
export async function markOutcomeUnknown(key: string, owner: string, detail: string, reconciliation?: unknown): Promise<void> {
  await (await db()).execute({
    sql: `UPDATE operation_idempotency
          SET operation_status='OUTCOME_UNKNOWN', last_error=?, reconciliation_json=?, lease_owner=NULL, lease_expires_at=NULL, updated_at=?
          WHERE key=?`,
    args: [detail.slice(0, 2000), reconciliation ? JSON.stringify(reconciliation) : null, new Date().toISOString(), key],
  });
}

export async function markReconciliationRequired(key: string, detail: string, reconciliation?: unknown): Promise<void> {
  await (await db()).execute({
    sql: `UPDATE operation_idempotency SET operation_status='RECONCILIATION_REQUIRED', last_error=?, reconciliation_json=?, updated_at=? WHERE key=?`,
    args: [detail.slice(0, 2000), reconciliation ? JSON.stringify(reconciliation) : null, new Date().toISOString(), key],
  });
}

/** Move an OUTCOME_UNKNOWN/RECONCILIATION_REQUIRED op to a verified terminal state after human/provider check. */
export async function reconcileOperation(key: string, outcome: "SUCCEEDED" | "FAILED", result: unknown, note: string): Promise<void> {
  const client = await db();
  const nowIso = new Date().toISOString();
  if (outcome === "SUCCEEDED") {
    await client.execute({
      sql: `UPDATE operation_idempotency SET operation_status='SUCCEEDED', status='done', result_json=?, reconciliation_json=?, last_error=NULL, updated_at=? WHERE key=?`,
      args: [JSON.stringify(result ?? null), JSON.stringify({ reconciledAt: nowIso, note }), nowIso, key],
    });
  } else {
    await client.execute({
      sql: `UPDATE operation_idempotency SET operation_status='FAILED', last_error=?, reconciliation_json=?, updated_at=? WHERE key=?`,
      args: [note.slice(0, 2000), JSON.stringify({ reconciledAt: nowIso, note }), nowIso, key],
    });
  }
}

/**
 * Run a side effect at-most-once-per-key with durable lifecycle.
 * - If already SUCCEEDED: return stored result WITHOUT re-executing.
 * - If OUTCOME_UNKNOWN/RECONCILIATION_REQUIRED: refuse; require reconciliation.
 * - If fn throws `OutcomeUnknownError`: persist OUTCOME_UNKNOWN; do NOT auto-retry.
 * - If fn throws otherwise AFTER side effect may have started... we cannot know; caller marks.
 */
export class OutcomeUnknownError extends Error {
  readonly reconciliation?: unknown;
  constructor(message: string, reconciliation?: unknown) {
    super(message);
    this.name = "OutcomeUnknownError";
    this.reconciliation = reconciliation;
  }
}

export async function runEffectivelyOnce<T>(
  key: string,
  kind: string,
  fn: (ctx: { operationKey: string; providerIdempotencyKey: string }) => Promise<T>,
  opts?: { leaseMs?: number; owner?: string },
): Promise<{ result: T; status: OperationStatus; replayed: boolean }> {
  const owner = opts?.owner ?? `worker-${process.pid}-${randomUUID().slice(0, 8)}`;
  const claim = await claimOperation(key, kind, owner, opts?.leaseMs);
  if (!claim.claimed) {
    const rec = claim.record;
    if (rec?.status === "SUCCEEDED") return { result: rec.result as T, status: "SUCCEEDED", replayed: true };
    if (rec?.status === "OUTCOME_UNKNOWN" || rec?.status === "RECONCILIATION_REQUIRED") {
      throw new InputError(`Operation "${key}" is ${rec.status}; human reconciliation required before any retry.`);
    }
    if (rec?.status === "FAILED") throw new InputError(`Operation "${key}" previously FAILED.`);
    throw new InputError(`Operation "${key}" already in progress.`);
  }
  await markExecuting(key, owner);
  // Provider idempotency key derived from stable operation key.
  const providerIdempotencyKey = `opk-${key}`.slice(0, 255);
  try {
    const result = await fn({ operationKey: key, providerIdempotencyKey });
    await markSucceeded(key, owner, result);
    return { result, status: "SUCCEEDED", replayed: false };
  } catch (err) {
    if (err instanceof OutcomeUnknownError) {
      await markOutcomeUnknown(key, owner, err.message, err.reconciliation);
      throw err;
    }
    // A plain error AFTER we started the side effect cannot prove no effect occurred.
    // Callers that can prove "no side effect happened" should throw PlainNoEffectError.
    if (err instanceof NoSideEffectError) {
      await markFailed(key, owner, err.message);
      throw err;
    }
    // Conservative: unknown outcome, not auto-retried.
    await markOutcomeUnknown(key, owner, `Ambiguous failure: ${err instanceof Error ? err.message : String(err)}`);
    throw err;
  }
}

/** Caller asserts the side effect definitively did NOT occur. */
export class NoSideEffectError extends Error {
  constructor(message: string) { super(message); this.name = "NoSideEffectError"; }
}

// ── Transactional outbox ─────────────────────────────────────────────────────

/** Enqueue an outbox event. Call inside the same DB write as the task transition where possible. */
export async function enqueueOutbox(operationKey: string, topic: string, payload: unknown): Promise<string> {
  const id = `ob-${randomUUID().slice(0, 12)}`;
  const nowIso = new Date().toISOString();
  await (await db()).execute({
    sql: `INSERT INTO outbox (id, operation_key, topic, payload_json, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'PENDING', ?, ?)`,
    args: [id, operationKey, topic, JSON.stringify(payload ?? {}), nowIso, nowIso],
  });
  return id;
}

/** Recovery worker: find PENDING outbox events (stuck dispatch). */
export async function listPendingOutbox(limit = 100): Promise<Array<{ id: string; operationKey: string; topic: string; payload: unknown; attempts: number }>> {
  const rows = await (await db()).execute({ sql: `SELECT * FROM outbox WHERE status='PENDING' ORDER BY created_at ASC LIMIT ?`, args: [limit] });
  return rows.rows.map((r) => ({
    id: String((r as Record<string, unknown>).id),
    operationKey: String((r as Record<string, unknown>).operation_key),
    topic: String((r as Record<string, unknown>).topic),
    payload: safeParse(String((r as Record<string, unknown>).payload_json ?? "{}")),
    attempts: Number((r as Record<string, unknown>).attempts ?? 0),
  }));
}

export async function markOutboxSent(id: string): Promise<void> {
  await (await db()).execute({ sql: `UPDATE outbox SET status='SENT', updated_at=? WHERE id=?`, args: [new Date().toISOString(), id] });
}

// ── Recovery worker ──────────────────────────────────────────────────────────

/** Detect stuck operations (expired leases, unknown outcomes, incomplete result persistence). */
export async function findStuckOperations(): Promise<OperationRecord[]> {
  const client = await db();
  const nowIso = new Date().toISOString();
  const rows = await client.execute({
    sql: `SELECT * FROM operation_idempotency
          WHERE operation_status IN ('CLAIMED','EXECUTING')
            AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?`,
    args: [nowIso],
  });
  return rows.rows.map((r) => rowToRecord(r as Record<string, unknown>));
}

export async function listUnknownOutcomes(): Promise<OperationRecord[]> {
  const rows = await (await db()).execute({
    sql: `SELECT * FROM operation_idempotency WHERE operation_status IN ('OUTCOME_UNKNOWN','RECONCILIATION_REQUIRED')`,
    args: [],
  });
  return rows.rows.map((r) => rowToRecord(r as Record<string, unknown>));
}

/**
 * Recovery worker entry point (run on boot + periodically).
 * Stuck CLAIMED/EXECUTING ops with expired leases are surfaced; NOT auto-retried
 * (an expired lease cannot prove no side effect occurred). Unknown outcomes require reconciliation.
 */
export async function recoverStuckOperations(): Promise<{ stuck: OperationRecord[]; unknown: OperationRecord[]; pendingOutbox: number }> {
  const stuck = await findStuckOperations();
  for (const op of stuck) await markReconciliationRequired(op.key, "Stuck operation with expired lease; verify external outcome before retry.", { detectedAt: new Date().toISOString() });
  const unknown = await listUnknownOutcomes();
  const pending = await listPendingOutbox();
  return { stuck, unknown, pendingOutbox: pending.length };
}
