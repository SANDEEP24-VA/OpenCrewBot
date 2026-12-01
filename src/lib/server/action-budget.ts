// Concurrency-safe per-run action budgets (SQLite), persisted across restarts.
// Atomic claim: UPDATE ... WHERE used < max. Only one claimant succeeds.
import { db } from "./db";

export interface BudgetClaim {
  granted: boolean;
  used: number;
  maxActions: number;
  scopeKey: string;
  reason?: string;
}

/** Atomically claim one action against `scopeKey`. */
export async function claimActionBudget(scopeKey: string, maxActions: number, windowMs = 0): Promise<BudgetClaim> {
  const client = await db();
  const now = new Date();
  const nowIso = now.toISOString();
  const windowStart = windowMs > 0 ? new Date(now.getTime() - windowMs).toISOString() : "1970-01-01T00:00:00.000Z";

  // Reset window if expired.
  await client.execute({
    sql: `INSERT INTO action_budgets (scope_key, used, max_actions, window_started_at, window_ms, updated_at)
          VALUES (?, 0, ?, ?, ?, ?)
          ON CONFLICT(scope_key) DO UPDATE SET max_actions=excluded.max_actions,
            used = CASE WHEN action_budgets.window_ms > 0 AND action_budgets.window_started_at <= ? THEN 0 ELSE action_budgets.used END,
            window_started_at = CASE WHEN action_budgets.window_ms > 0 AND action_budgets.window_started_at <= ? THEN excluded.window_started_at ELSE action_budgets.window_started_at END`,
    args: [scopeKey, maxActions, nowIso, windowMs, nowIso, windowStart, windowStart],
  });

  const res = await client.execute({
    sql: `UPDATE action_budgets SET used = used + 1, updated_at = ? WHERE scope_key = ? AND used < max_actions`,
    args: [nowIso, scopeKey],
  });
  const row = (await client.execute({ sql: `SELECT used, max_actions FROM action_budgets WHERE scope_key = ?`, args: [scopeKey] })).rows[0] as unknown as { used: number; max_actions: number } | undefined;
  const used = Number(row?.used ?? 0);
  const max = Number(row?.max_actions ?? maxActions);
  return res.rowsAffected === 1
    ? { granted: true, used, maxActions: max, scopeKey }
    : { granted: false, used, maxActions: max, scopeKey, reason: `budget exhausted ${used}/${max}` };
}

export async function getBudgetUsage(scopeKey: string): Promise<{ used: number; maxActions: number }> {
  const row = (await (await db()).execute({ sql: `SELECT used, max_actions FROM action_budgets WHERE scope_key=?`, args: [scopeKey] })).rows[0] as unknown as { used: number; max_actions: number } | undefined;
  return { used: Number(row?.used ?? 0), maxActions: Number(row?.max_actions ?? 0) };
}

/** Release a claimed action (e.g. cancelled before execution). */
export async function releaseActionBudget(scopeKey: string): Promise<void> {
  await (await db()).execute({ sql: `UPDATE action_budgets SET used = MAX(0, used - 1), updated_at=? WHERE scope_key=?`, args: [new Date().toISOString(), scopeKey] });
}
