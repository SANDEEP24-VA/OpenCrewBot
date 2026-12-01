// Server-side session store + persisted login rate limiting (SQLite).
// Stateless signature verification (auth.verifySession) remains for fast checks;
// ACTIVE session checks additionally consult the server-side store for revocation.
import { db } from "./db";

function sessionIdFromToken(token: string): string | undefined {
  const dot = token.lastIndexOf(".");
  if (dot < 1) return undefined;
  try {
    const payload = token.slice(0, dot);
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { n?: string };
    return data.n;
  } catch { return undefined; }
}

export async function registerSession(token: string, opts: { subject: string; expiresAtMs: number; ip?: string; userAgent?: string }): Promise<void> {
  const id = sessionIdFromToken(token);
  if (!id) return;
  const nowIso = new Date().toISOString();
  await (await db()).execute({
    sql: `INSERT INTO auth_sessions (id, subject, created_at, expires_at, revoked_at, last_seen_at, ip, user_agent)
          VALUES (?, ?, ?, ?, NULL, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
    args: [id, opts.subject, nowIso, new Date(opts.expiresAtMs).toISOString(), nowIso, opts.ip ?? null, opts.userAgent ?? null],
  });
}

/** Session rotation: revoke old session id; caller creates + registers a fresh session. */
export async function revokeSessionId(id: string): Promise<void> {
  if (!id) return;
  await (await db()).execute({ sql: `UPDATE auth_sessions SET revoked_at=? WHERE id=?`, args: [new Date().toISOString(), id] });
}

export { sessionIdFromToken };

/** Revoke a session by raw token (safe logout / session revocation). */
export async function revokeSession(token: string | undefined): Promise<void> {
  if (!token) return;
  const id = sessionIdFromToken(token);
  if (!id) return;
  await (await db()).execute({ sql: `UPDATE auth_sessions SET revoked_at=? WHERE id=?`, args: [new Date().toISOString(), id] });
}

/** Revoke ALL sessions for a subject (owner). */
export async function revokeAllSessions(subject: string): Promise<void> {
  await (await db()).execute({ sql: `UPDATE auth_sessions SET revoked_at=? WHERE subject=? AND revoked_at IS NULL`, args: [new Date().toISOString(), subject] });
}

/** Is this session active (not revoked, not expired) in the server-side store? Fail closed. */
export async function isSessionActive(token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const id = sessionIdFromToken(token);
  if (!id) return false;
  try {
    const row = (await (await db()).execute({ sql: `SELECT revoked_at, expires_at FROM auth_sessions WHERE id=?`, args: [id] })).rows[0] as unknown as { revoked_at: string | null; expires_at: string } | undefined;
    if (!row) return false; // unknown session id -> fail closed
    if (row.revoked_at) return false;
    if (row.expires_at <= new Date().toISOString()) return false;
    // touch last_seen
    void (await db()).execute({ sql: `UPDATE auth_sessions SET last_seen_at=? WHERE id=?`, args: [new Date().toISOString(), id] }).catch(() => {});
    return true;
  } catch { return false; }
}

// ── Persisted login rate limiting ──

export async function checkRateLimit(key: string, maxAttempts: number, windowMs: number): Promise<{ allowed: boolean; retryAfterMs: number }> {
  const client = await db();
  const now = Date.now();
  const resetAt = new Date(now + windowMs).toISOString();
  const nowIso = new Date(now).toISOString();
  await client.execute({
    sql: `INSERT INTO auth_rate_limits (key, count, reset_at, updated_at) VALUES (?, 0, ?, ?)
          ON CONFLICT(key) DO UPDATE SET count = CASE WHEN auth_rate_limits.reset_at <= ? THEN 0 ELSE auth_rate_limits.count END,
            reset_at = CASE WHEN auth_rate_limits.reset_at <= ? THEN excluded.reset_at ELSE auth_rate_limits.reset_at END`,
    args: [key, resetAt, nowIso, nowIso, nowIso],
  });
  const row = (await client.execute({ sql: `SELECT count, reset_at FROM auth_rate_limits WHERE key=?`, args: [key] })).rows[0] as unknown as { count: number; reset_at: string } | undefined;
  const count = Number(row?.count ?? 0);
  const retryAfterMs = Math.max(0, Date.parse(row?.reset_at ?? resetAt) - now);
  return { allowed: count < maxAttempts, retryAfterMs };
}

export async function recordRateLimitFailure(key: string, windowMs: number): Promise<void> {
  const client = await db();
  const now = Date.now();
  await client.execute({
    sql: `INSERT INTO auth_rate_limits (key, count, reset_at, updated_at) VALUES (?, 1, ?, ?)
          ON CONFLICT(key) DO UPDATE SET count = auth_rate_limits.count + 1, updated_at=?`,
    args: [key, new Date(now + windowMs).toISOString(), new Date(now).toISOString(), new Date(now).toISOString()],
  });
}

export async function clearRateLimit(key: string): Promise<void> {
  await (await db()).execute({ sql: `DELETE FROM auth_rate_limits WHERE key=?`, args: [key] });
}
